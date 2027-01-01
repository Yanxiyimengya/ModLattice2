// Rebuild from unpacked Mojang/bedrock-samples tags. Use actual server schemas,
// never the documentation index or beta. Keep additions per game AND format.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {parse} from 'jsonc-parser';

const samples=process.argv[2]??'.cache/native-research/samples';
const releases=JSON.parse(fs.readFileSync('electron/platforms/bedrock/compatibility/releases.json'));
const formats={}, additions={}, patterns={}, sampleOnly={};
const intern=values=>{
  const names=values.map(key=>key.replace(/^minecraft:/,'')).sort();
  if(!names.length)return '';
  const match=Object.keys(additions).find(k=>String(additions[k])===String(names));
  const key=match??'set'+Object.keys(additions).length;
  additions[key]=names;
  return key;
};
for(const version of ['1.26.40','1.26.50','1.26.60','1.26.70']){
  const dir=path.join(samples,releases[version].sample,'metadata/json_schemas/server/entity');
  const sorted=fs.readdirSync(dir).filter(v=>/^1\.\d+\.\d+$/.test(v)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  assert.equal(sorted.at(-1),version);
  // A server schema can omit a key used in the same release's retail pack.
  // Record that conflict at the actual file format, without granting support.
  const actors=path.join(samples,releases[version].sample,'behavior_pack/entities');
  const observed=new Map();
  for(const name of fs.readdirSync(actors).filter(f=>f.endsWith('.json')).sort()){
    const doc=parse(fs.readFileSync(path.join(actors,name),'utf8'));
    const body=doc['minecraft:entity'];
    const keys=observed.get(doc.format_version)??new Set();
    for(const group of [body.components,...Object.values(body.component_groups??{})])
      for(const key of Object.keys(group??{}))keys.add(key);
    observed.set(doc.format_version,keys);
  }
  const seen=new Set();
  formats[version]={};
  for(const format of sorted){
    const schema=JSON.parse(fs.readFileSync(path.join(dir,format,'Entity component definitions.json')));
    const keys=Object.keys(schema.properties);
    assert([...seen].every(key=>keys.includes(key)),'Removal requires a separate registry interval');
    formats[version][format]=intern(keys.filter(k=>!seen.has(k)));
    for(const k of keys)seen.add(k);
    const expressions=Object.keys(schema.patternProperties??{});
    const missing=[...observed.get(format)??[]].filter(k=>!seen.has(k)&&!expressions.some(re=>new RegExp(re).test(k)));
    if(missing.length)sampleOnly[version+'/'+format]=missing.sort();
    for(const re of expressions){
      const key=re.replace('behavior.','behavior\\.');
      (patterns[key]??={})[version]??=format;
    }
    for(const [re,games] of Object.entries(patterns))if(games[version])
      assert(expressions.some(e=>e.replace('behavior.','behavior\\.')===re));
  }
}
fs.writeFileSync('electron/platforms/bedrock/compatibility/entityKeys.json',JSON.stringify({formats,additions,patterns,sampleOnly},null,2)+'\n');
