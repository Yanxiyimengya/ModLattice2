// Keep dist-electron relocatable alongside dist and the application's dependencies.
import { cpSync, readFileSync } from 'node:fs';
const source = new URL('../vendor/script-api/', import.meta.url);
const target = new URL('../dist-electron/platforms/bedrock/language/script-api/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('catalog.json', source), 'utf8'));
for (const name of ['catalog.json', 'LICENSE.md', ...catalog.map(entry => entry.file)]) {
  if (!/^[\w.-]+$/.test(name)) throw Error('Invalid SDK filename');
  cpSync(new URL(name, source), new URL(name, target));
}
cpSync(new URL('../electron/platforms/bedrock/language/mct/LICENSE.md', import.meta.url),
  new URL('../mct/LICENSE.md', target));
cpSync(new URL('../docs/language/THIRD_PARTY.md', import.meta.url),
  new URL('../THIRD_PARTY.md', target));
