// Compile only the names and allowed state values from each pinned release.
// Block IDs must agree with the registry already used for vanilla gates.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const releases=read('electron/platforms/bedrock/compatibility/releases.json');
const pins=read('scripts/bedrock-sources.json').bedrock;
const {block}=read('electron/platforms/bedrock/compatibility/registries.json');
const {targets}=read('electron/platforms/bedrock/compatibility/snapshots.json');
const states=[],shapes=[],groups=[],profiles={};
function intern(list,value) {
  const text=JSON.stringify(value);
  const idx=list.findIndex(e=>JSON.stringify(e)===text);
  return idx<0?list.push(value)-1:idx;
}
for (const [version,{sample}] of Object.entries(releases)) {
  const cwd=path.join(root,'.cache/native-research/samples',sample);
  const relative='metadata/vanilladata_modules/mojang-blocks.json';
  const hash=execFileSync('git',['rev-parse',pins[sample]+':'+relative],{cwd,encoding:'utf8',windowsHide:true,
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'}}).trim();
  const bytes=fs.readFileSync(path.join(cwd,relative));
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),hash,version);
  const {block_properties:properties,data_items:items}=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
  const expected=Object.entries(block).flatMap(([mask,names])=>mask.split(',').includes(String(targets.indexOf(version)))?names:[]);
  assert.deepEqual(items.map(b=>b.name.slice(10)).sort(),expected.sort(),sample);
  const specs=new Map(),type={string:'string',bool:'boolean',int:'number'};
  for(const {name,values,type:kind} of properties) {
    const vals=values.map(row=>row.value);
    // Only this pinned, unused declaration repeats "down". It supplies no
    // evidence for a block or custom trait. Keep failing on any other anomaly.
    if (version==='1.26.30' && name==='minecraft:sixteen_way_rotation') {
      assert.deepEqual(vals,['down','up','north','south','west','east',...Array(10).fill('down')]);
      assert(!items.some(row=>row.properties.some(p=>p.name===name)));
      continue;
    }
    assert(vals.length && new Set(vals).size===vals.length && !specs.has(name),name);
    assert(vals.every(v=>typeof v===type[kind] && (kind!=='int'||Number.isSafeInteger(v))),name);
    specs.set(name,intern(states,{name,values:vals}));
  }
  const blocks=new Map();
  let count=0;
  for(const row of items) {
    const keys=row.properties.map(p=>p.name);
    assert(row.name.startsWith('minecraft:') && keys.every(k=>specs.has(k)) && keys.length===new Set(keys).size,row.name);
    if (!keys.length) continue;
    const shape=intern(shapes,keys.sort().map(k=>specs.get(k)));
    if(!blocks.has(shape)) blocks.set(shape,[]);
    blocks.get(shape).push(row.name.slice(10));
    count++;
  }
  profiles[version]=[...blocks].map(([shape,names])=>intern(groups,{shape,blocks:names.sort()}));
  console.log(version,items.length,'IDs',count,'with states',properties.length,'declared properties');
}
const file=path.join(root,'electron/platforms/bedrock/compatibility/blockStates.json');
const output=JSON.stringify({profiles,groups,states,shapes})+'\n';
if (process.argv.includes('--check')) assert.equal(fs.readFileSync(file,'utf8'),output,'Regenerate blockStates.json');
else fs.writeFileSync(file,output);
