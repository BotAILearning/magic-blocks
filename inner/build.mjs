import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(root, '../web');
const buildNumber = Number(process.argv[2] || 10);
if (!Number.isInteger(buildNumber) || buildNumber < 1 || buildNumber > 9999) {
  throw new Error('Expected a UPK build number from 1 to 9999.');
}
const stage = await fs.mkdtemp(path.join(root, '.stage-'));
const dist = path.join(root, 'dist');
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
try {
  process.chdir(stage);
  await fs.writeFile('package.json', JSON.stringify(pkg));
  await fs.mkdir('public');
  for (const name of ['game.css', 'engine.js', 'ui.js']) {
    await fs.copyFile(path.join(source, name), path.join('public', name));
  }
  const template = await fs.readFile(path.join(source, 'index.html'), 'utf8');
  const html = template.replace(/(\.\/(?:game\.css|engine\.js|ui\.js))"/g, '$1?v=' + buildNumber + '"');
  await fs.writeFile('index.html', html.replace('</body>',
    '<script type="module" src="./shell.js"></script></body>'));
  await fs.copyFile(path.join(root, 'shell.js'), 'shell.js');
  const { UgosViteBuilder } = await import('@ugreen-nas/builder-open/vite');
  const { build } = await import('vite');
  const builder = new UgosViteBuilder({
    windowConfig: {
      title: '魔法方块', width: 960, height: 800, resizable: true,
      background: '#fff5f7', group: pkg.appId, maxCount: 1,
    },
    getIgnoreFolder: patterns => patterns,
  });
  // The official builder defaults to a Git revision count. This project uses the UPK build.
  builder.hooks.beforeBuild.tap(async () => {
    const file = path.join(stage, 'public', 'version.json');
    const metadata = JSON.parse(await fs.readFile(file, 'utf8'));
    metadata.version = buildNumber;
    metadata.fullVersion = 'v' + pkg.version + '.' + String(buildNumber).padStart(4, '0');
    await fs.writeFile(file, JSON.stringify(metadata, null, 2));
  });
  await build({
    root: stage, base: './', configFile: false,
    plugins: builder.pluginEntry(), build: {outDir: dist, emptyOutDir: true},
  });
} finally {
  process.chdir(root);
  // On Windows the esbuild worker holds its initial working directory open.
  const {createRequire} = await import('node:module');
  const require = createRequire(import.meta.url);
  await createRequire(require.resolve('vite/package.json'))('esbuild').stop();
  await fs.rm(stage, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
