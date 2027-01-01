// Regenerate this notice after dependency changes. Preserve the installed license texts.
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
const packages = ['typescript', 'jsonc-parser', 'vscode-languageserver', 'vscode-languageserver-protocol',
  'vscode-languageserver-types', 'vscode-languageserver-textdocument', 'vscode-jsonrpc',
  'vscode-json-languageservice', 'vscode-uri', '@vscode/l10n'];
const read = file => readFileSync(file,'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trim();
const notices = new Map();
function include(name, file) {
  const text = read(file);
  if (!notices.has(text)) notices.set(text, []);
  notices.get(text).push(name);
}
include('Minecraft Creator Tools 082858f • Copyright 2026 Mojang AB', 'electron/platforms/bedrock/language/mct/LICENSE.md');
include('Microsoft Minecraft Script API typings', 'vendor/script-api/LICENSE.md');
for (const id of packages) {
  const dir = 'node_modules/' + id + '/';
  const pkg = JSON.parse(read(dir + 'package.json'));
  const title = id + ' ' + pkg.version + ' (' + pkg.license + ')';
  const files = readdirSync(dir).filter(name => /^(license|thirdpartynotice)/i.test(name));
  if (id === '@vscode/l10n' && pkg.license === 'MIT' && !files.length) {
    // npm 0.0.18 declares Microsoft Corporation and MIT without a separate text.
    include(title, 'vendor/script-api/LICENSE.md');
  } else {
    if (!files.some(name=>/^license/i.test(name))) throw Error('Review ' + title);
    for (const file of files) include(title + ' / ' + file, dir + file);
  }
}
mkdirSync('docs/language', { recursive:true });
const pages = ['# Language service dependency notices\n',
  'Reproduced license and notice texts are grouped where identical.\n'];
for (const [text, names] of notices) {
  pages.push('## ' + names.join(', ') + '\n\n' + text.split('\n').map(line=>'    ' + line).join('\n') + '\n');
}
writeFileSync('docs/language/THIRD_PARTY.md',pages.join('\n'));
