// Explicit maintainer operation. No network, no upstream scripts or VS Code runtime.
import ts from 'typescript';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const cwd = process.argv[2];
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
if (!revision.startsWith('082858f')) throw Error('Re-audit before changing Creator Tools revision');
const out = 'electron/platforms/bedrock/language/mct';
mkdirSync(out, { recursive: true });
copyFileSync(path.join(cwd, 'LICENSE.md'), out + '/LICENSE.md');
writeFileSync(out + '/REVISION', revision + '\n');
const seen = new Set();
function include(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const source = path.join(cwd, 'app/src', name);
  const dest = path.join(out, name);
  mkdirSync(path.dirname(dest), { recursive: true });
  let text = readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
  if (name.endsWith('.ts')) {
    if (name.startsWith('langcore/json/')) {
      // Import the protocol data types only. The generators import the web app's entire Database.
      const { statements } = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
      text = text.split('/**')[0] + '// ModLattice: protocol types only.\n' +
        statements.filter(n => ts.isEnumDeclaration(n) || (ts.isInterfaceDeclaration(n) && n.name.text !== 'ICompletionContext'))
          .map(n => n.getFullText()).join('\n') + '\n';
    }
    for (const imp of ts.preProcessFile(text, true).importedFiles) {
      if (imp.fileName === 'jsonc-parser') continue;
      if (!imp.fileName.startsWith('.')) throw Error(name + ' unexpected import ' + imp.fileName);
      const file = path.posix.join(path.posix.dirname(name), imp.fileName);
      include(file.endsWith('.json') ? file : file + '.ts');
    }
  }
  writeFileSync(dest, text);
}
['lsp/BedrockLanguageService.ts', 'knowledge/data/bedrock-knowledge.preview.json',
  'minecraft/ComponentDescriptions.ts', 'minecraft/ComponentFormatHistory.ts'].forEach(include);
const descriptions = readFileSync(out + '/minecraft/ComponentDescriptions.ts', 'utf8');
const groups = descriptions.split(/^\s*\/\/ ── (?:Block|Item) Components .+$/m);
if (groups.length !== 3) throw Error('Review component categories');
const names = text => [...text.matchAll(/^  "(minecraft:[^"]+)":/gm)].map(m => m[1]);
writeFileSync(out + '/minecraft/groups.json', JSON.stringify({
  entity: names(groups[0]), block: names(groups[1]), item: names(groups[2]),
}, null, 2) + '\n');
console.log([...seen]);
