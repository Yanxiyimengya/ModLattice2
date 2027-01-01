// Maintainer-only refresh, never invoked on build or project open.
// Only read registry metadata and the declared, integrity-checked type files.
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dest = 'vendor/script-api';
const modules = ['server', 'common', 'server-ui', 'vanilla-data', 'server-admin', 'server-net',
  'server-gametest', 'server-editor', 'debug-utilities', 'diagnostics'];
const targets = new Set(Object.keys(JSON.parse(readFileSync(new URL('../electron/platforms/bedrock/compatibility/releases.json', import.meta.url)))));
// --extend keeps previously pinned declarations and types. A full refresh
// always re-downloads and verifies every tarball.
const reuse = new Map(process.argv.includes('--extend')
  ? JSON.parse(readFileSync(join(dest, 'catalog.json'))).map(row=>[row.file,row.integrity]) : []);
const catalog = [];
async function download(url) {
  if (new URL(url).origin !== 'https://registry.npmjs.org') throw Error(url);
  for (let i = 0; i < 3; i++) {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
    } catch (e) { if (i === 2) throw e; }
  }
  throw Error(url);
}
function files(data) {
  const tar = gunzipSync(data, { maxOutputLength: 32 << 20 });
  const result = new Map();
  for (let i = 0; i + 512 <= tar.length && tar[i];) {
    const name = tar.toString('utf8', i, i + 100).split('\0')[0];
    const size = parseInt(tar.toString('ascii', i + 124, i + 136), 8);
    if (!Number.isSafeInteger(size) || size < 0) throw Error(name);
    result.set(name, tar.subarray(i + 512, i + 512 + size));
    i += 512 + Math.ceil(size / 512) * 512;
  }
  return result;
}
mkdirSync(dest, { recursive: true });
const registry = await Promise.all(modules.map(async id =>
  JSON.parse(await download('https://registry.npmjs.org/@minecraft%2f' + id))));
const releases = registry[3].time;
const queue = [];
for (const [i, registryEntry] of registry.entries()) {
  const id = modules[i];
  for (const [version, pkg] of Object.entries(registryEntry.versions)) {
    const beta = version.match(/^(\d+\.\d+\.\d+-beta)\.(\d+\.\d+\.\d+)-stable$/);
    if (id === 'vanilla-data' ? !targets.has(version) :
      !/^\d+\.\d+\.\d+$/.test(version) && !(beta && targets.has(beta[2]))) continue;
    if (pkg.license !== 'MIT') throw Error(pkg.name + ' ' + version + ' ' + pkg.license);
    const released = [...targets].find(v => releases[v]?.slice(0, 10) === registryEntry.time[version].slice(0, 10));
    const file = id + '-' + version + '.d.ts.gz';
    const entry = { name: pkg.name, version: beta?.[1] ?? version, game: beta?.[2], released: beta ? undefined : released,
      file, integrity: pkg.dist.integrity, requires: { ...pkg.dependencies, ...pkg.peerDependencies } };
    if (reuse.has(file)) {
      if (reuse.get(file)!==entry.integrity) throw Error('Registry integrity changed for '+file);
      if (!gunzipSync(readFileSync(join(dest,file)), { maxOutputLength: 32 << 20 }).length) throw Error(file);
      catalog.push(entry);
      continue;
    }
    queue.push(async () => {
      const packed = await download(pkg.dist.tarball);
      if ('sha512-' + createHash('sha512').update(packed).digest('base64') !== pkg.dist.integrity) throw Error(pkg.name);
      const tar = files(packed);
      const src = id === 'vanilla-data' ? Buffer.from(JSON.stringify(Object.fromEntries([...tar].filter(([n]) =>
        /^package\/(lib\/)?[\w-]+\.d\.ts$/.test(n)).map(([n,b]) => [n.split('/').at(-1), b.toString('utf8')])))) :
        tar.get('package/index.d.ts') ?? tar.get('package/' + pkg.types);
      if (!src) throw Error(pkg.name + ' ' + [...tar.keys()].slice(0, 10));
      writeFileSync(join(dest, file), gzipSync(src, { level: 9 }));
      const license = [...tar.keys()].find(name => /^package\/licen[sc]e(\.\w+)?$/i.test(name));
      if (license) writeFileSync(join(dest, id + '.LICENSE'), tar.get(license));
      catalog.push(entry);
    });
  }
}
console.log('Downloading', queue.length);
await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await queue.shift()(); }));
writeFileSync(join(dest, 'catalog.json'), JSON.stringify(catalog.sort((a,b) => a.file.localeCompare(b.file,'en')), null, 2) + '\n');
