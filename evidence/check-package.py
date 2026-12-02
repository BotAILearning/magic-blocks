from pathlib import Path
from hashlib import sha256
import json, struct, io, tarfile, sys, re, gzip
root = Path(__file__).resolve().parent.parent
browser_report = sys.argv[sys.argv.index('--browser-report')+1] if '--browser-report' in sys.argv else 'browser-results.json'
web_checks = ({name:sha256((root/'web'/name).read_bytes()).hexdigest() for name in (['index.html','engine.js','ui.js','game.css'] + (['privacy.html','licenses.html','support.html'] if '--offline-pages' in sys.argv else []))}
              if '--magic' in sys.argv else json.loads((root/'evidence'/browser_report).read_text('utf-8'))['digests'])
version = sys.argv[1]
assert re.fullmatch(r'\d+\.\d+\.\d+\.\d{4}', version)
results = []
for package in sorted((root/'release').glob(f'*_{version}.upk')):
    b = package.read_bytes()
    magic = b'UGREEN-PKG-FORMAT'
    assert b.startswith(magic)
    cursor = len(magic)
    entries = {}
    while cursor < len(b):
        field, length, tail = b[cursor:].split(b':', 2)
        size = int(length)
        assert len(tail) >= size and field not in entries
        entries[field] = tail[:size]
        cursor += len(field) + len(length) + 2 + size
    assert set(entries) == {b'sig',b'pub',b'ico',b'ugb',b'obj'}
    with tarfile.open(fileobj=io.BytesIO(entries[b'ugb'])) as outer:
        item, = outer.getmembers()
        data = outer.extractfile(item).read()
    with tarfile.open(fileobj=io.BytesIO(data)) as inner:
        config = json.loads(inner.extractfile('./config.json').read())
        arch = config['arch']
        assert package.name.startswith(arch+'_nasync_')
        assert config['productSeries'] == 'nasync'
        assert config['appId'] == 'com.personal.nightfall.blocks'
        assert config['version']['version']==version
        assert config['version']['lowVersion']=='1.18.0.0000'
        assert set(config['baseAccessInfo']['supports'])=={'app','pc'}
        inner_app = '--inner' in sys.argv[2:]
        assert config['baseAccessInfo']['openType'] == ('inner' if inner_app else 'tab')
        command = config['runtimeEnvironment']['service']['execStart']
        program = inner.getmember('./'+command)
        assert program.mode==0o755
        elf = inner.extractfile(program).read()
        assert elf[:6] == b'\x7fELF\x02\x01'
        assert struct.unpack_from('<H',elf,18)[0]=={'amd64':62,'arm64':183}[arch]
        assert inner.extractfile('./icon.png').read()==entries[b'ico']
        if '--embedded' in sys.argv[2:]:
            if '--native-reference' in sys.argv[2:]:
                baseline_version = sys.argv[sys.argv.index('--native-reference')+1]
                prior = json.loads((root/'evidence'/f'package-{baseline_version}.json').read_text('utf-8'))
                baseline = next(item for item in prior if item['arch']==arch)
                assert sha256(elf).hexdigest() == baseline['elfSha256']
            else:
                for name, digest in web_checks.items():
                    reference = (root / 'web' / name).read_bytes()
                    assert sha256(reference).hexdigest() == digest and reference in elf
            phoff = struct.unpack_from('<Q', elf, 32)[0]
            phsize, phcount = struct.unpack_from('<HH', elf, 54)
            segments = [struct.unpack_from('<II', elf, phoff+i*phsize) for i in range(phcount)]
            assert not any(kind==3 for kind,flags in segments), 'dynamic loader dependency'
            assert not any(kind==1 and flags & 3 == 3 for kind,flags in segments), 'writable executable load segment'
            stack_flags = [flags for kind,flags in segments if kind==0x6474e551]
            assert all(not (flags & 1) for flags in stack_flags), 'executable stack requested'
        payload = {f.name.removeprefix('./www/'):sha256(inner.extractfile(f).read()).hexdigest() for f in inner if f.isfile() and f.name.startswith('./www/')}
        if inner_app:
            tested = json.loads((root/'evidence'/f'inner-v{version}.json').read_text('utf-8'))
            assert all(payload[k]==v for k,v in tested['resources'].items())
            frontend = json.loads(inner.extractfile('./www/version.json').read())
            assert frontend['id'] == config['appId'] and frontend['fullVersion']=='v'+version
            assert frontend['author'] == 'Bot' and frontend['version']==int(version.split('.')[-1])
            assert frontend['windowConfig']['resizable'] and frontend['windowConfig']['group']==config['appId']
            assert all(payload[k]==sha256((root/'web'/k).read_bytes()).hexdigest() for k in ['engine.js','ui.js','game.css'])
            for name, digest in payload.items():
                assert sha256((root/'inner/dist'/name).read_bytes()).hexdigest() == digest
                if name.endswith('.gz'):
                    uncompressed = gzip.decompress(inner.extractfile('./www/'+name).read())
                    assert sha256(uncompressed).hexdigest() == payload[name[:-3]]
        else:
            assert payload==web_checks
        assert all(m.isfile() or m.isdir() for m in inner)
        license_files = {m.name for m in inner if m.isfile() and m.name.startswith('./licenses/')}
        for name in license_files:
            assert Path(name).name == name.removeprefix('./licenses/')
            expected = root/'package/rootfs_common'/name
            if not expected.is_file():
                expected = root/'build/stage/rootfs_common'/name
            assert inner.extractfile(name).read() == expected.read_bytes()
        assert {m.name for m in inner if m.isfile()} - license_files == {
            './.check-app', './config.json', './icon.png', './'+command,
            *('./www/'+name for name in payload)}
        assert not config.get('isDockerApp')
        assert config['runtimeEnvironment']['user']['createMethod'] == 'internal'
        assert config['runtimeEnvironment']['ports'] == [
            {'key':'http','protocol':'tcp','scope':'all',
             'inject':[{'type':'env','name':'APP_HTTP_PORT'}]}]
        i18n = config['i18n']
        assert {s['langName'] for s in i18n} == {'zh-CN','en-US'}
        if '--magic' in sys.argv[2:]:
            assert {s['langName']:s['name'] for s in i18n} == {'zh-CN':'魔法方块','en-US':'Magic Blocks'}
            assert frontend['windowConfig']['title'] == '魔法方块'
            assert entries[b'ico'] == (root/'package/rootfs_common/icon.png').read_bytes()
            assert struct.unpack_from('>II', entries[b'ico'], 16) == (256, 256)
            assert './licenses/ugreen-core.txt' in license_files
        if '--branding' in sys.argv[2:]:
            for s in i18n:
                assert s['author'] == 'Bot' and s['publisher'] == 'Bot', s
                assert s['official'] == s['publisherLink'] == 'https://qiapp.online/', s
        compliance={}
        if '--public-pages' in sys.argv:
            migrated = int(version.split('.')[-1])>=10
            for name in ['privacy.html','licenses.html','support.html']:
                assert name not in payload and not any(path.endswith('/'+name) for path in payload)
                assert (root/('docs' if migrated else 'web')/name).read_bytes() not in elf
            base='https://botailearning.github.io/magic-blocks/' if migrated else 'https://qiapp.online/magic-blocks/'
            expected={
                'privacyPolicyLink':[base+'privacy.html'],
                'licenceAgreementLink':[base+'licenses.html'],
                'technicalSupportLink':[base+'support.html'],
                'sourceCodeLink':['https://ziglang.org/download/0.15.2/zig-0.15.2.tar.xz',
                                  'https://registry.npmjs.org/@ugreen-nas/core/-/core-1.7.42.tgz'],
            }
            if migrated: expected['sourceCodeLink'].insert(0,'https://github.com/BotAILearning/magic-blocks')
            def collect(node):
                if isinstance(node,dict):
                    for key,value in node.items():
                        if key in expected:
                            assert key not in compliance and value==expected[key],(key,value)
                            compliance[key]=value
                        else: collect(value)
                elif isinstance(node,list):
                    for value in node: collect(value)
            collect(config)
            assert compliance==expected,compliance
        results.append(dict(compliance=compliance,name=package.name,size=len(b),sha256=sha256(b).hexdigest(),arch=arch,elfMode=oct(program.mode),elfSha256=sha256(elf).hexdigest(),stackMarker=stack_flags if '--embedded' in sys.argv else None,openType=config['baseAccessInfo']['openType'],i18n=i18n,web=payload))
assert {r['arch'] for r in results} == {'amd64','arm64'} and len(results)==2
(root/'evidence'/f'package-{version}.json').write_text(json.dumps(results,indent=2),'utf-8')
print([(r['name'],r['size'],r['sha256']) for r in results])
