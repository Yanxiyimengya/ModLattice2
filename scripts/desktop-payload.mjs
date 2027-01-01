// TypeScript does not remove outputs of moved or deleted files. Only copy the
// current build's modules and explicitly staged resources into a release.
import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

function check(file, directory) {
  const info = lstatSync(file);
  if (info.isSymbolicLink() || relative(file, realpathSync(file)) ||
      !(directory ? info.isDirectory() : info.isFile() && info.nlink === 1))
    throw Error('Unexpected build entry: ' + file);
}

function files(dir, visit, prefix = '') {
  check(dir, true);
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, item.name);
    const key = prefix + item.name;
    if (item.isDirectory() && !item.isSymbolicLink()) files(file, visit, key + '/');
    else {
      check(file, false);
      visit(key, file);
    }
  }
}

function mainOutputs(root) {
  const required = new Map();
  files(join(root, 'electron'), name => {
    if (name.endsWith('.d.ts')) return;
    if (name.endsWith('.ts')) required.set(name.slice(0, -3) + '.js', undefined);
    else if (name.endsWith('.json')) required.set(name, undefined);
  });
  const sdk = join(root, 'vendor/script-api');
  check(join(sdk, 'catalog.json'), false);
  const catalog = JSON.parse(readFileSync(join(sdk, 'catalog.json'), 'utf8'));
  for (const name of ['catalog.json', 'LICENSE.md', ...catalog.map(row => row.file)]) {
    if (!/^[\w.-]+$/.test(name) || name === '.' || name === '..') throw Error('Invalid SDK entry');
    required.set('platforms/bedrock/language/script-api/' + name, join(sdk, name));
  }
  required.set('platforms/bedrock/language/mct/LICENSE.md', join(root, 'electron/platforms/bedrock/language/mct/LICENSE.md'));
  required.set('platforms/bedrock/language/THIRD_PARTY.md', join(root, 'docs/language/THIRD_PARTY.md'));
  required.set('agent/speech/NOTICE.md', join(root, 'vendor/dictation/NOTICE.md'));
  files(join(root, 'vendor/dictation/notices'), (name, source) => {
    if (/\.(?:txt|md)$/i.test(name)) required.set('agent/speech/notices/' + name, source);
  });
  return required;
}

export function copyDesktopPayload(root, app) {
  const required = mainOutputs(root);
  const entries = [];
  files(join(root,'docs/script-api'),(name,file)=>{
    if (/^(zh-CN|en-US)\/[a-z0-9][a-z0-9_-]{0,63}\.md$/.test(name)) entries.push([file,join(app,'docs/script-api',name)]);
  });
  let obsolete = 0;
  files(join(root, 'dist-electron'), (name, file) => {
    if (!required.has(name)) { obsolete++; return; }
    const original = required.get(name);
    if (original) {
      check(original, false);
      if (!readFileSync(original).equals(readFileSync(file))) throw Error('Staged resource differs: ' + name);
    }
    required.delete(name);
    entries.push([file, join(app, 'dist-electron', name)]);
  });
  if (required.size) throw Error('Missing compiled file: ' + required.keys().next().value);
  const renderer = new Map();
  files(join(root, 'dist'), (name, file) => {
    if (name !== 'index.html' && !/^assets\/[\w.-]+-[a-zA-Z0-9_-]{8}\.(?:js|css|ttf|woff2?)$/.test(name))
      throw Error('Unexpected renderer file: ' + name);
    renderer.set(name, file);
    entries.push([file, join(app, 'dist', name)]);
  });
  if (!renderer.has('index.html')) throw Error('Missing renderer entry');
  // Follow Vite's references, including dynamic imports and relative font URLs.
  // A stale file from a prior bundle can also have a valid hashed filename.
  const reachable = new Set(['index.html']);
  for (const name of reachable) {
    const file = renderer.get(name);
    if (!file) throw Error('Missing renderer asset: ' + name);
    if (!/\.(?:html|js|css)$/.test(name)) continue;
    const references = /["'\x60(/]([\w.-]+-[\w-]{8}\.(?:js|css|ttf|woff2?))(?=["'\x60)?#])/g;
    for (const match of readFileSync(file, 'utf8').matchAll(references)) reachable.add('assets/' + match[1]);
  }
  for (const name of renderer.keys())
    if (!reachable.has(name)) throw Error('Unreferenced renderer asset: ' + name);
  for (const [source, target] of entries) {
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target, constants.COPYFILE_EXCL);
  }
  return { included: entries.length, obsolete };
}
