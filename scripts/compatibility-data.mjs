// Offline. Only index identifiers and exact SDK coordinates from the pinned MIT declarations.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

const folder = new URL('../electron/platforms/bedrock/compatibility/', import.meta.url);
const vendor = new URL('../vendor/script-api/', import.meta.url);
const read = url => JSON.parse(readFileSync(url,'utf8'));
const releases = read(new URL('releases.json',folder));
const targets = Object.keys(releases);
// Membership indices have a chronological meaning when a name is absent on an earlier target.
assert.deepEqual(targets,[...targets].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})),'Keep releases in game version order');
const catalog = read(new URL('catalog.json',vendor));
const ids = new Map();
const registries={block:'block',biome:'biome',camera:'cameraPresets',entity:'entity'};
const registryIds=Object.fromEntries(Object.keys(registries).map(kind=>[kind,new Map()]));
for (const [index,version] of targets.entries()) {
  const profile = releases[version];
  assert.ok(profile.sample.startsWith('v'+(profile.base??version)+'.'),'Mismatched sample tag for '+version);
  for (const [name,api] of [['@minecraft/server',profile.server],['@minecraft/server-ui',profile.ui]])
    assert.ok(catalog.some(e=>e.name===name && !e.game && e.version===api),'Missing stable SDK '+name+' '+api);
  const entry = catalog.find(x => x.name === '@minecraft/vanilla-data' && x.version === version);
  assert.ok(entry,'Missing vanilla-data for '+version);
  const types = JSON.parse(gunzipSync(readFileSync(new URL(entry.file,vendor))));
  const body = types['mojang-item.d.ts'].split('enum MinecraftItemTypes {')[1].split('}')[0];
  const items = new Set([...body.matchAll(/"minecraft:([\w.-]+)"/g)].map(m=>m[1]));
  assert.ok(items.size > 1000, version);
  for (const id of items) ids.set(id,(ids.get(id) ?? []).concat(index));
  for (const [kind,file] of Object.entries(registries)) {
    const declaration=types['mojang-'+file+'.d.ts'];
    const names=new Set([...declaration.matchAll(/= "(?:minecraft:)?([\w.-]+)"/g)].map(m=>m[1]));
    assert.ok(names.size>3,version+' '+kind);
    const registry=registryIds[kind];
    for (const name of names) registry.set(name,(registry.get(name)??[]).concat(index));
  }
}
const groups = {};
for (const id of [...ids.keys()].sort()) (groups[ids.get(id).join(',')] ??= []).push(id);
const modules = catalog.filter(e => !['@minecraft/vanilla-data','@minecraft/common'].includes(e.name) &&
  (!e.game || targets.includes(e.game))).map(({name,version,game,released,requires}) =>
  ({name,version,game,released,requires}));
const data = JSON.stringify({ targets, groups, modules },null,2)+'\n';
const out = new URL('snapshots.json',folder);
if (process.argv.includes('--check')) assert.equal(readFileSync(out,'utf8').replaceAll('\r\n','\n'),data);
else writeFileSync(out,data);
const facts={};
for (const [kind,registry] of Object.entries(registryIds)) {
  const masks={};
  for (const name of [...registry.keys()].sort()) (masks[registry.get(name).join(',')]??=[]).push(name);
  facts[kind]=masks;
}
const scopes=new URL('registries.json',folder);
const content=JSON.stringify(facts,null,2)+'\n';
if (process.argv.includes('--check')) assert.equal(readFileSync(scopes,'utf8').replaceAll('\r\n','\n'),content);
else writeFileSync(scopes,content);
console.log('Versioned registries',Object.fromEntries(Object.entries(registryIds).map(([k,m])=>[k,m.size])));
console.log(targets.length,'targets,',ids.size,'item IDs,',modules.length,'module versions');
