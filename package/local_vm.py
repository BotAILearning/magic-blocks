"""Offline Linux packaging and service smoke tests using an Alpine initramfs in QEMU.

Windows host: see package/BUILD.md for the required tool layout. The ordinary
Linux build does not require this helper. No NAS or guest network is touched.
"""
import argparse
import base64
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import stat
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parent.parent
TOOLS = ROOT / 'build/tools'
STAGE = ROOT / 'build/stage'
OUT = ROOT / 'release'


def run(cmd, **kwargs):
    return subprocess.run(cmd, check=True, **kwargs)


def archive(output, alpine, extras):
    ino = 0
    with gzip.open(output, 'wb', compresslevel=3) as stream:
        def record(name, mode, data=b'', device=(0, 0)):
            nonlocal ino
            ino += 1
            name = name.encode() + b'\x00'
            metadata = [ino, mode, 0, 0, 1, 0, len(data), 0, 0, *device, len(name), 0]
            header = b'070701' + ''.join(f'{n:08x}' for n in metadata).encode()
            stream.write(header + name + b'\x00' * (-(len(header) + len(name)) % 4))
            stream.write(data + b'\x00' * (-len(data) % 4))

        with tarfile.open(alpine) as src:
            for m in src:
                name = m.name.removeprefix('./')
                if name in ('.', 'dev/console', 'dev/null'):
                    continue
                if m.isdir():
                    record(name, stat.S_IFDIR | m.mode)
                elif m.issym():
                    record(name, stat.S_IFLNK | m.mode, m.linkname.encode())
                elif m.isfile() or m.islnk():
                    record(name, stat.S_IFREG | m.mode, src.extractfile(m).read())
        record('dev/console', stat.S_IFCHR | 0o600, device=(5, 1))
        record('dev/null', stat.S_IFCHR | 0o666, device=(1, 3))
        for name, perms, data in extras:
            record(name, (stat.S_IFDIR if data is None else stat.S_IFREG) | perms, data or b'')
        record('TRAILER!!!', 0)


def debian_loader():
    data = (TOOLS/'ugcli-libc6.deb').read_bytes()
    expected = 'ba4f88f73dbc3ae9055f3c20f4523bfdbaf1ad13ff95e258924f77d20b4fbedf'
    assert data.startswith(b'!<arch>\n') and hashlib.sha256(data).hexdigest() == expected
    offset = 8
    while offset+60 <= len(data):
        h = data[offset:offset+60]
        size = int(h[48:58])
        if h[:16].strip().rstrip(b'/').startswith(b'data.tar'):
            with tarfile.open(fileobj=io.BytesIO(data[offset+60:offset+60+size])) as bundle:
                files = [(m.name.rsplit('/', 1)[-1], m.mode, bundle.extractfile(m).read())
                         for m in bundle if m.isfile() and '/lib/x86_64-linux-gnu/' in m.name and '.so' in m.name]
                assert {'ld-linux-x86-64.so.2', 'libc.so.6'} <= {name for name, *_ in files}
                loader = next((mode, contents) for name, mode, contents in files if name == 'ld-linux-x86-64.so.2')
                return [('lib64', 0o755, None), ('lib64/ld-linux-x86-64.so.2', *loader),
                        ('glibc', 0o755, None), *(('glibc/'+name, mode, contents) for name, mode, contents in files)]
        offset += 60 + size + size % 2
    raise RuntimeError('Debian glibc data archive not found')


INIT = r'''#!/bin/sh
set -eu
PATH=/bin:/sbin:/usr/bin:/usr/sbin
trap 'echo VM_FAILED; poweroff -f' EXIT
mount -t proc proc /proc
mount -t sysfs sysfs /sys
uname -m
ip link set lo up
if test -d /direct; then
  export APP_HTTP_PORT=21818
  /service &
  server=$!
  for name in index.html game.css engine.js ui.js; do
    route="$name"; test "$name" != index.html || route=""
    for i in 1 2 3 4 5; do
      if wget -q -O /tmp/response "http://127.0.0.1:$APP_HTTP_PORT/$route"; then break; fi
      sleep 1
    done
    cmp "/direct/$name" /tmp/response
    echo "HTTP_OK /$route"
  done
  for page in privacy.html licenses.html support.html; do
    if wget -S -O /dev/null "http://127.0.0.1:$APP_HTTP_PORT/$page" 2>/tmp/not-found; then exit 1; fi
    grep -q '404 Not Found' /tmp/not-found
    echo "PUBLIC_ONLY /$page"
  done
  kill "$server"
fi
if test -d /project; then
  cd /project
  LD_LIBRARY_PATH=/glibc /ugcli --version
  LD_LIBRARY_PATH=/glibc /ugcli check
  LD_LIBRARY_PATH=/glibc /ugcli pack --arch all --product-series nasync --build BUILD_NUMBER
  for pkg in build_dir/pkgs/upk/*.upk; do
    echo "PACKAGE_START $(basename "$pkg")"
    base64 "$pkg"
    echo PACKAGE_END
  done
fi
echo VM_OK
trap - EXIT
poweroff -f
'''


def prepare(number):
    metadata = json.loads((ROOT/'inner/dist/version.json').read_text(encoding='utf-8'))
    if metadata.get('version') != number:
        raise ValueError(f'Build inner/dist for build number {number} before packaging.')
    header = STAGE / 'generated/assets.h'
    header.parent.mkdir(parents=True, exist_ok=True)
    run(['node', ROOT/'package/service/embed.cjs', header])
    for arch, target in [('amd64', 'x86_64-linux-musl'), ('arm64', 'aarch64-linux-musl')]:
        dest = STAGE / f'rootfs_{arch}/bin/nightfall'
        dest.parent.mkdir(parents=True, exist_ok=True)
        run([TOOLS/'zig-x86_64-windows-0.15.2/zig.exe', 'cc', '-target', target,
             '-static', '-Os', '-s', '-Wall', '-Wl,-z,noexecstack', '-I', header.parent,
             ROOT/'package/service/main.c', '-o', dest], env=None)


def start(arch, number, smoke_only):
    machine, console, kernel = {
        'amd64': (['-machine', 'pc'], 'ttyS0', 'vmlinuz-virt'),
        'arm64': (['-machine', 'virt', '-cpu', 'cortex-a57'], 'ttyAMA0', 'vmlinuz-arm64'),
    }[arch]
    alpine = TOOLS / f'miniroot-{arch}.tar.gz'
    assert hashlib.sha256(alpine.read_bytes()).hexdigest() == (TOOLS/f'{arch}.sha256').read_text().split()[0]
    extras = [('init', 0o755, INIT.replace('BUILD_NUMBER', str(number)).encode())]
    if not smoke_only:
        extras.extend([('service', 0o755, (STAGE/f'rootfs_{arch}/bin/nightfall').read_bytes()), ('direct', 0o755, None)])
        extras.extend(('direct/'+name, 0o644, (ROOT/'web'/name).read_bytes()) for name in ['index.html','game.css','engine.js','ui.js'])
        if arch == 'amd64':
            extras.extend(debian_loader())
            extras.extend([('ugcli', 0o755, (TOOLS/'ugcli-linux').read_bytes()), ('project', 0o755, None),
                           ('project/project.yaml', 0o644, (ROOT/'package/project.yaml').read_bytes())])
            for prefix, folder in [('rootfs_amd64', STAGE/'rootfs_amd64'), ('rootfs_arm64', STAGE/'rootfs_arm64'),
                                   ('rootfs_common', ROOT/'package/rootfs_common'), ('rootfs_common/www', ROOT/'inner/dist')]:
                extras.append(('project/'+prefix, 0o755, None))
                for path in sorted(folder.rglob('*')):
                    name = 'project/'+prefix+'/'+path.relative_to(folder).as_posix()
                    binary = '/bin/' in name
                    extras.append((name, 0o755 if path.is_dir() or binary else 0o644, None if path.is_dir() else path.read_bytes()))
    initrd = TOOLS / f'magic-{arch}.cpio.gz'
    archive(initrd, alpine, extras)
    qemu_arch = 'x86_64' if arch=='amd64' else 'aarch64'
    qdir = TOOLS/'qemu-stable'
    command = [str(qdir/f'qemu-system-{qemu_arch}.exe'), *machine, '-m', '512', '-smp', '2', '-display', 'none',
               '-monitor', 'none', '-serial', 'stdio', '-no-reboot', '-nic', 'none', '-kernel', str(TOOLS/kernel),
               '-initrd', str(initrd), '-append', f'console={console} quiet panic=1 rdinit=/init']
    log = ROOT/'build'/f'linux-{arch}.log'
    with log.open('wb') as f:
        proc = subprocess.run(command, cwd=qdir, stdout=f, stderr=subprocess.STDOUT, timeout=600)
    text = log.read_text(errors='replace')
    if proc.returncode:
        raise RuntimeError(f'QEMU {arch} exited {proc.returncode}:\n{text[-3000:]}')
    assert '\nVM_OK' in text, text[-3000:]
    pkgs = re.findall(r'^PACKAGE_START ([^\s]+)\n([A-Za-z0-9+/=\n]+?)\nPACKAGE_END', text, re.M)
    if arch == 'amd64' and not smoke_only:
        expected = {f'{a}_nasync_com.personal.nightfall.blocks_1.0.0.{number:04}.upk' for a in ('amd64','arm64')}
        assert {name for name, _ in pkgs} == expected
        OUT.mkdir(parents=True, exist_ok=True)
        for name, encoded in pkgs:
            data = base64.b64decode(''.join(encoded.split()), validate=True)
            assert data.startswith(b'UGREEN-PKG-FORMAT')
            (OUT / name).write_bytes(data)
            print(name, len(data), hashlib.sha256(data).hexdigest())
    print(arch, re.sub(r'PACKAGE_START.*?PACKAGE_END', '[UPK bytes]', text, flags=re.S).strip())


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--build', type=int, default=10)
    ap.add_argument('--smoke-only', action='store_true')
    args = ap.parse_args()
    if not 1 <= args.build <= 9999:
        ap.error('build must be 1–9999')
    if not args.smoke_only:
        prepare(args.build)
    # Run both ELF smoke tests before publishing packages out of the amd64 guest.
    for arch in ('arm64', 'amd64'):
        start(arch, args.build, args.smoke_only)


if __name__ == '__main__':
    main()
