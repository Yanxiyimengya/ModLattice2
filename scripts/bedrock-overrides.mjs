// Derive an offline index from pinned Bedrock Samples trees. Keep file hashes,
// field types and names only; the editor reads source JSON from a local pack.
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
const profiles={},sources=[],shapes=[];
// Display guesses for implicit vanilla icons. These are never item IDs,
// declared references, or inputs to the exported pack.
const iconHints={
  appleEnchanted:'apple_golden',golden_apple:'apple_golden',golden_carrot:'carrot_golden',
  baked_potato:'potato_baked',poisonous_potato:'potato_poisonous',beef:'beef_raw',chicken:'chicken_raw',
  porkchop:'porkchop_raw',muttonRaw:'mutton_raw',muttonCooked:'mutton_cooked',cooked_beef:'beef_cooked',
  cooked_chicken:'chicken_cooked',cooked_porkchop:'porkchop_cooked',cooked_rabbit:'rabbit_cooked',
  beetroot_seeds:'seeds_beetroot',melon_seeds:'seeds_melon',pumpkin_seeds:'seeds_pumpkin',wheat_seeds:'seeds_wheat',
};
function intern(table,value) {
  const key=JSON.stringify(value);
  const index=table.findIndex(e=>JSON.stringify(e)===key);
  return index<0?table.push(value)-1:index;
}
function describe(value) {
  if (value===null) return 'null';
  if (Array.isArray(value)) return value.map(describe);
  if (typeof value!=='object') return typeof value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,describe(value[key])]));
}
for (const [version,{sample}] of Object.entries(releases)) {
  const cwd=path.join(root,'.cache/native-research/samples',sample);
  const metadata='metadata/vanilladata_modules/mojang-items.json';
  const roles={recipes:'recipe',loot_tables:'loot',trading:'trade'};
  const evidence=new Map();
  const atlasFile='resource_pack/textures/item_texture.json';
  const textures=new Map();
  const tree=execFileSync('git',['ls-tree','-r',pins[sample],'--','behavior_pack/items',metadata,
    atlasFile,'resource_pack/textures/items',
    ...Object.keys(roles).map(folder=>'behavior_pack/'+folder)],
    {cwd,encoding:'utf8',maxBuffer:8*1024*1024,env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'}});
  const files=new Map();
  for (const line of tree.trim().split('\n')) {
    const [header,file]=line.split('\t');
    if (file?.endsWith('.png')) textures.set(file,header.split(' ')[2]);
    if (!file?.endsWith('.json') || file.startsWith('resource_pack/textures/items/')) continue;
    const bytes=fs.readFileSync(path.join(cwd,file));
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),header.split(' ')[2],file);
    const text=bytes.toString('utf8').replace(/^\uFEFF/,'');
    const role=roles[file.split('/')[1]];
    if (!role) {files.set(file,text);continue;}
    function observe(value,key,parent) {
      if (value && typeof value==='object') {
        for (const [k,v] of Object.entries(value)) observe(v,k,value);
      } else if (typeof value==='string' && value.startsWith('minecraft:') &&
          (role==='loot'?key==='name' && parent.type==='item':key==='item' || role==='recipe' &&
            ['result','ingredient','input','output','reagent','template','addition','base'].includes(key))) {
        if (!evidence.has(value)) evidence.set(value,new Set());
        evidence.get(value).add(role);
      }
    }
    const errors=[];
    observe(jsonc.parse(text,errors));
    assert.deepEqual(errors,[],file);
  }
  const rows=JSON.parse(files.get(metadata)).data_items;
  const atlas=jsonc.parse(files.get(atlasFile)).texture_data;
  files.delete(atlasFile);
  function preview(name,icons) {
    const stem=name.slice(10);
    const key=icons[0]??(Object.hasOwn(atlas,stem)?stem:iconHints[stem]);
    if (!key || !Object.hasOwn(atlas,key)) return;
    const raw=atlas[key].textures;
    const value=Array.isArray(raw)?raw[0]:raw;
    if (typeof value!=='string') return;
    const file=value+'.png',entry='resource_pack/'+file;
    if (!textures.has(entry)) return;
    const bytes=fs.readFileSync(path.join(cwd,entry));
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),textures.get(entry),entry);
    assert.equal(bytes.readUInt32BE(0),0x89504e47,entry);
    return {key,file,sha256:createHash('sha256').update(bytes).digest('hex'),declared:icons.includes(key)};
  }
  const table=profiles[version]=[];
  for (const [file,text] of files) if (file!==metadata) {
    const errors=[];
    const doc=jsonc.parse(text,errors);
    assert.deepEqual(errors,[],file);
    const name=doc['minecraft:item'].description.identifier;
    assert.equal(file,'behavior_pack/items/'+name.slice(10)+'.json');
    const exact=rows.filter(e=>e.name===name);
    const matches=exact.length?exact:rows.filter(e=>e.serialization_id==='item.'+name.slice(10));
    const row=matches.length===1?matches[0]:undefined;
    const components=doc['minecraft:item'].components??{};
    const icon=components['minecraft:icon'];
    const icons=typeof icon==='string'?[icon]:typeof icon?.texture==='string'?[icon.texture]:Object.values(icon?.textures??{}).filter(k=>typeof k==='string');
    const shape=Object.fromEntries(Object.entries(components).map(([k,v])=>[k,intern(shapes,describe(v))]));
    const sha256=createHash('sha256').update(text).digest('hex');
    const observed=[...(evidence.get(name)??[])].sort();
    table.push(intern(sources,{name,format:doc.format_version,sha256,shape,icons,canonical:row?.command_name??row?.name??'',
      observed,preview:preview(name,icons)}));
  }
  assert.equal(new Set(table.map(i=>sources[i].name)).size,table.length);
  console.log(version,table.length,'overwritable item definitions');
}
const target=path.join(root,'electron/platforms/bedrock/compatibility/itemOverrides.json');
const output=JSON.stringify({profiles,sources,shapes})+'\n';
if (process.argv.includes('--check')) assert.equal(fs.readFileSync(target,'utf8'),output,'Regenerate itemOverrides.json');
else fs.writeFileSync(target,output);
