// Pinned projection of interoperable syntax facts only. Input files and prose stay outside the build.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const base = process.argv[2];
assert.ok(base, 'Usage: node scripts/item-schema.mjs <directory containing v*/metadata> [--fetch] [--check]');
const sources = JSON.parse(readFileSync(new URL('item-sources.json',import.meta.url),'utf8'));
const output = new URL('../electron/platforms/bedrock/items/schema.json',import.meta.url);
const sets = [], shapes = [], profiles = [];
const legacy = new Set(['armor','chargeable','on_use','on_use_on','render_offsets','use_duration','weapon','item_storage']);
const keywords = new Set(('title type properties description oneOf $ref required items propertyNames additionalProperties '+
  'minimum maximum enum minLength maxLength $metaProperties pattern minItems maxItems $schema $id $defs definitions '+
  'x-minecraft-version deprecated default x-runtime-constraint-description x-regex-flags').split(' '));
function intern(pool, value) {
  const key = JSON.stringify(value);
  const i = pool.findIndex(v=>JSON.stringify(v)===key);
  return i < 0 ? pool.push(value)-1 : i;
}
function verify(bytes,source) {
  assert.equal(createHash('sha256').update(bytes).digest('hex'),source.sha256,source.tag+'/'+source.file);
}
if (process.argv.includes('--fetch')) for (const source of sources) {
  assert.match(source.tag,/^v[0-9.]+$/);
  assert.match(source.file,/^metadata\/json_schemas\/[a-zA-Z0-9_ ./-]+\.json$/);
  assert.ok(!source.file.includes('..'));
  const dest=join(base,source.tag,source.file);
  if (existsSync(dest)) continue;
  const url='https://raw.githubusercontent.com/Mojang/bedrock-samples/'+source.tag+'/'+encodeURI(source.file);
  const response=await fetch(url,{signal:AbortSignal.timeout(30000)});
  assert.ok(response.ok,url+' '+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  verify(bytes,source);
  mkdirSync(dirname(dest),{recursive:true});
  writeFileSync(dest,bytes,{flag:'wx'});
}
const files = sources.map(source=>{
  const bytes = readFileSync(join(base,source.tag,source.file));
  verify(bytes,source);
  return JSON.parse(bytes);
});
function resolve(doc, node, hops=0) {
  if (!node.$ref) return node;
  assert.match(node.$ref,/^#\/(definitions|\$defs)\/\d+$/);
  const [,dict,id] = node.$ref.split('/');
  const value = doc[dict][id];
  assert.ok(value && hops<8, node.$ref);
  return {...resolve(doc,value,hops+1),...node};
}
const components = doc => resolve(doc,doc.properties.components ?? doc).properties;
const modern = new Set(Object.keys(components(files.at(-1))));
assert.equal(modern.size,45,'Review additions/removals, release gates and test matrix');
function normalize(doc, raw, depth = 0) {
  assert.ok(depth < 16, 'Recursive type needs review');
  const node = resolve(doc, raw);
  for (const key of Object.keys(node)) assert.ok(keywords.has(key),'Review new schema keyword '+key);
  assert.notEqual(node.additionalProperties,false,'Review closed object before importing');
  const next = n=>normalize(doc,n,depth+1);
  const out = {};
  if (node.oneOf) {
    const branches = [];
    for (const alt of node.oneOf.map(next)) for (const entry of alt.anyOf ?? [alt]) intern(branches,entry);
    if (branches.length===1) Object.assign(out,branches[0]);
    else out.anyOf = branches;
  } else {
    assert.ok(['object','array','number','integer','string','boolean'].includes(node.type),JSON.stringify(node).slice(0,100));
    out.type = node.type;
  }
  if (node.properties) out.properties = Object.fromEntries(Object.keys(node.properties).sort().map(k=>[k,next(node.properties[k])]));
  if (node.required?.length) out.required = [...node.required].sort();
  if (node.items) out.items = next(node.items);
  if (node.propertyNames) out.propertyNames=next(node.propertyNames);
  if (node.deprecated) out.deprecated=true;
  if (typeof node.additionalProperties === 'object') out.additionalProperties = next(node.additionalProperties);
  if (node.enum) {
    assert.ok(node.enum.every(v=>typeof v==='string'));
    if (node.enum.length>40) out.enumSet = intern(sets,[...new Set(node.enum)].sort());
    else out.enum = node.enum;
  }
  if (node.pattern && /^[a-z_]+(\|[a-z_]+)+$/.test(node.pattern)) out.enum = node.pattern.split('|');
  else if (node.pattern) out.pattern = node.pattern;
  for (const name of ['minItems','maxItems','minLength','maxLength','minimum','maximum','default']) {
    let v = node[name];
    if (v===undefined || name==='maxLength' && !Number.isSafeInteger(v)) continue;
    // Generated C++ float limits include numeric_limits<float>::min() even on fields defaulting to 0.
    if (typeof v==='number' && node.type==='number') v = v>0 && v<1e-35 ? 0 : Number(v.toPrecision(7));
    out[name] = v;
  }
  return out;
}
for (const [i,doc] of files.entries()) {
  const {tag,file,format} = sources[i];
  const entries = Object.entries(components(doc)).filter(([name])=>{
    assert.ok(modern.has(name) || legacy.has(name.slice(10)),'Review legacy component '+name);
    return modern.has(name);
  });
  const fields = Object.fromEntries(entries.map(([key,v])=>[key.slice(10),intern(shapes,normalize(doc,v))]));
  assert.ok(fields.wearable !== undefined && fields.icon !== undefined,format);
  profiles.push({format,tag,file,fields});
}
const result = JSON.stringify({profiles,shapes,sets},null,2)+'\n';
if (process.argv.includes('--check')) assert.equal(readFileSync(output,'utf8').replaceAll('\r\n','\n'),result,'Regenerate schema.json and review the diff');
else writeFileSync(output,result);
console.log(profiles.length,'profiles,',shapes.length,'shapes,',sets.length,'shared enums');
