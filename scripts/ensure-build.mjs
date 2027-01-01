import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// npm start runs the compiled desktop app. Shared electron/ modules, including
// translations, are also bundled by Vite, so check both outputs for those.
const modified = file => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
function changed(folder, since) {
  return modified(folder) > since || readdirSync(folder, { recursive: true })
    .some(file => modified(join(folder, file)) > since);
}

const renderer = Math.min(modified('dist/index.html'),modified('dist/particle-preview.html'));
const both = Math.min(renderer, modified('dist-electron/main.js'), modified('dist-electron/preload.js'));
if (!both || ['package.json', 'package-lock.json', 'tsconfig.electron.json'].some(file => modified(file) > both)
    || ['index.html', 'particle-preview.html', 'tsconfig.json', 'vite.config.ts'].some(file => modified(file) > renderer)
    || changed('electron', both) || changed('scripts', both) || changed('src', renderer)) {
  const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
