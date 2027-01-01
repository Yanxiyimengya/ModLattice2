// A portable Windows distribution. Use the installed Electron binary and
// production main-process dependencies only. No network or npm install.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyDesktopPayload } from './desktop-payload.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Requires Windows x64');
const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = dir => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
const { name, version, main } = pkg(root);
const [mode, tag, ...extra] = process.argv.slice(2);
if (mode && (mode !== '--snapshot' || !/^[a-z][a-z0-9_-]{0,47}$/i.test(tag ?? '') || extra.length))
  throw Error('Usage: node scripts/package-win.mjs [--snapshot NAME]');
const releases = join(root, 'releases');
mkdirSync(releases, { recursive: true });
// A named verification build must never replace an existing package.
const release = tag ? join(releases, 'snapshot-' + tag) : releases;
if (tag) mkdirSync(release);
const dir = mkdtempSync(join(release, 'windows-'));
const app = join(dir, 'resources', 'app');
cpSync(join(root, 'node_modules/electron/dist'), dir, {
  recursive: true, filter: path => !path.endsWith('default_app.asar'),
});
renameSync(join(dir, 'electron.exe'), join(dir, 'ModLattice2.exe'));
mkdirSync(app, { recursive: true });
writeFileSync(join(app, 'package.json'), JSON.stringify({ name, version, main }));
const payload = copyDesktopPayload(root, app);
const copied = new Set();
function dependency(id) {
  if (copied.has(id)) return;
  copied.add(id);
  const folder = join('node_modules', id);
  const source = join(root, folder);
  cpSync(source, join(app, folder), { recursive: true });
  for (const dep of Object.keys(pkg(source).dependencies ?? {})) dependency(dep);
}
const richText = ['markdown-it', '@mdit/plugin-tex', 'remend', 'highlight.js', 'katex', 'image-size'];
for (const id of Object.keys(pkg(root).dependencies)) {
  // Vue and editor UI dependencies are already bundled by Vite.
  if (!['vue', 'lattice-ui', 'three', 'monaco-editor', ...richText].includes(id)) dependency(id);
}
// Retain notices for the bundled parsers, fonts and highlighter without shipping their sources.
for (const id of [...richText, '@mdit/helper', 'linkify-it', 'mdurl', 'punycode.js', 'uc.micro', 'entities']) {
  const nested = join(root, 'node_modules/markdown-it/node_modules', id);
  const dir = statSync(nested, { throwIfNoEntry: false })?.isDirectory() ? nested : join(root, 'node_modules', id);
  for (const name of readdirSync(dir).filter(file => /^license/i.test(file)))
    cpSync(join(dir, name), join(app, 'notices', id, name));
}

const zip = join(release, 'ModLattice2-' + version + '-win-x64.zip');
const tar = join(process.env.SystemRoot, 'System32', 'tar.exe');
const run = args => execFileSync(tar, args, { windowsHide: true, encoding: 'utf8', maxBuffer: 16 << 20 });
run(['-acf', zip, '-C', dir, '.']);
const entries = run(['-tf', zip]).trim().split(/\r?\n/).map(s => s.replaceAll('\\', '/'));
// A *.node.js file is JavaScript (e.g. @exodus/bytes), not a native
// *.node module. Keep rejecting native modules and compressed sidecars.
const forbidden = entries.filter(s =>
  /(?:\.onnx|\.node(?!\.js$)|\.ort|\.bin\.gz|\/tokens\.txt|\/(?:onnxruntime|sherpa-onnx)[^/]*\.dll)(?:\..*)?$/i.test(s)
  || /\/(?:vendor|validation|dictation|speech\/resources|node_modules\/sherpa-onnx[^/]*)\//i.test(s));
if (forbidden.length) throw Error('Unexpected optional files in ZIP: ' + forbidden.join(', '));
for (const file of ['ModLattice2.exe', main, 'dist/index.html', 'dist/particle-preview.html', 'agent/speech/NOTICE.md',
  'dist-electron/protocols/cli.js', 'dist-electron/protocols/mcp.js', 'dist-electron/protocols/global-mcp.js', 'dist-electron/protocols/headless.js',
  'dist-electron/kernel/index.js', 'dist-electron/platforms/bedrock/index.js'])
  if (!entries.some(s => s.endsWith('/' + file))) throw Error('Missing ' + file);
console.log(JSON.stringify({ zip, bytes: statSync(zip).size, entries: entries.length, forbidden, dir, payload }, null, 2));
