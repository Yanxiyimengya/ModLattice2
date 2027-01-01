// Generate facts, never copy sample documents or infer membership across releases.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import jsonc from 'jsonc-parser';

const root=fileURLToPath(new URL('..',import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const releases=read('electron/platforms/bedrock/compatibility/releases.json');
const pins=read('scripts/bedrock-sources.json').bedrock;
const output={profiles:{},observations:[],examples:[],declarations:[],filterTypes:[]};
const put=(array,value)=>{
  const pos=array.findIndex(other=>JSON.stringify(other)===JSON.stringify(value));
  return pos<0?array.push(value)-1:pos;
};
for (const [version,{sample}] of Object.entries(releases)) {
  const cwd=path.join(root,'.cache/native-research/samples',sample);
  const paths=execFileSync('git',['ls-tree','-r',pins[sample],'--','behavior_pack/biomes','behavior_pack/spawn_rules',
    'documentation/Biomes.html','documentation/Features.html','documentation/Entities.html'],
    {cwd,encoding:'utf8',env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'}});
  const seen=new Set(),tags=new Map(),examples=new Set(),types=new Set();
  let biomes=0,filters=0;
  function filter(row) {
    if (!row || typeof row!=='object') return;
    if (row.test==='has_biome_tag' && typeof row.value==='string') {
      seen.add(row.value);
      filters++;
    }
    for (const value of Object.values(row)) filter(value);
  }
  for (const line of paths.split('\n')) {
    const [blob,file]=line.split('\t');
    if (!file?.match(/\.(?:json|html)$/)) continue;
    const content=fs.readFileSync(path.join(cwd,file));
    assert.equal(createHash('sha1').update('blob '+content.length+'\0').update(content).digest('hex'),blob.split(' ')[2],file);
    if (file.endsWith('.html')) {
      const html=content.toString('utf8');
      if (file.endsWith('Entities.html')) {
        const section=html.split('id="is_biome"')[1]?.split('<h1>')[0]?.split('The Biome type to test')[1]??'';
        for (const [,row] of section.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
          const value=row.replace(/<[^>]*>/g,' ').trim();
          if (/^[a-z][a-z_]+$/.test(value)) types.add(value);
        }
        continue;
      }
      // The 1.20.60 tag still illustrates the legacy 1.12 biome layout.
      // These bare keys are example tags, not declarations in a stock pack.
      if (version==='1.20.60' && file.endsWith('Biomes.html')) {
        const example=JSON.parse(html.match(/<textarea [^>]+>([\s\S]*?)<\/textarea>/)[1]).plains;
        assert.equal(example.format_version,'1.12.0');
        for (const [name,value] of Object.entries(example))
          if (/^[a-z_]+$/.test(name) && JSON.stringify(value)==='{}') examples.add(name);
      }
      for (const m of html.matchAll(/"minecraft:tags"\s*:\s*\{\s*"tags"\s*:\s*(\[[^\]]*\])/g))
        for (const id of JSON.parse(m[1])) examples.add(id);
      for (const m of html.matchAll(/"test"\s*:\s*"has_biome_tag"[^{}]*"value"\s*:\s*"([^"]+)"/g)) examples.add(m[1]);
      continue;
    }
    const issues=[];
    const doc=jsonc.parse(content.toString('utf8').replace(/^\uFEFF/,''),issues,{allowTrailingComma:true});
    assert.deepEqual(issues,[],file);
    if (file.startsWith('behavior_pack/spawn_rules/')) {
      for (const condition of doc['minecraft:spawn_rules']?.conditions??[]) filter(condition['minecraft:biome_filter']);
    } else {
      const biome=doc['minecraft:biome'];
      const name=biome.description.identifier;
      assert(/^(?:minecraft:)?[a-z0-9_]+$/.test(name),name);
      for (const tag of biome.components['minecraft:tags']?.tags??[]) {
        if (!tags.has(tag)) tags.set(tag,new Set());
        tags.get(tag).add(name.replace(/^minecraft:/,''));
      }
      biomes++;
    }
  }
  assert(seen.size && examples.has('overworld') && examples.has('forest'));
  assert(types.size && types.has('plain') && types.has('the_nether'),sample);
  const byTag=Object.fromEntries([...tags.keys()].sort().map(key=>[key,[...tags.get(key)].sort()]));
  output.profiles[version]={types:put(output.filterTypes,[...types].sort()),observed:put(output.observations,[...seen].sort()),
    examples:put(output.examples,[...examples].sort()),members:biomes?put(output.declarations,byTag):null};
  console.log(sample,{filters,observed:seen.size,biomes,declared:tags.size,types:types.size});
}
const dest=path.join(root,'electron/platforms/bedrock/compatibility/biomeTags.json');
const text=JSON.stringify(output)+'\n';
if (process.argv.includes('--check')) assert.equal(fs.readFileSync(dest,'utf8').replace(/\r\n/g,'\n'),text);
else fs.writeFileSync(dest,text);
