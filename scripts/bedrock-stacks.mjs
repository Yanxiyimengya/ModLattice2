// Build a role-scoped index of actual legacy spellings and aux values.
// Names here are not general-purpose item identifiers or command completions.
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
const snapshots=read('electron/platforms/bedrock/compatibility/snapshots.json');
const common=new Set(Object.entries(snapshots.groups)
  .filter(([k])=>k.split(',').length===snapshots.targets.length).flatMap(([,names])=>names));
const profiles={},entries=[],indices=new Map();
const items='metadata/vanilladata_modules/mojang-items.json';
const blocks='metadata/vanilladata_modules/mojang-blocks.json';
const atlas='resource_pack/textures/item_texture.json';
const roles={recipes:'recipe',loot_tables:'loot',trading:'trade'};
const slots=['result','input','output','ingredients','reagent','template','base','addition','unlock'];

function intern(row) {
  const key=JSON.stringify(row);
  if (!indices.has(key)) indices.set(key,entries.push(row)-1);
  return indices.get(key);
}
for (const [version,{sample}] of Object.entries(releases)) {
  const cwd=path.join(root,'.cache/native-research/samples',sample);
  const tree=execFileSync('git',['ls-tree','-r',pins[sample],'--',items,blocks,atlas,
    ...Object.keys(roles).map(k=>'behavior_pack/'+k)],{cwd,encoding:'utf8',maxBuffer:8*1024*1024,
      env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'}});
  const files=new Map();
  for (const line of tree.trim().split('\n')) {
    const [header,file]=line.split('\t');
    if (!file?.endsWith('.json')) continue;
    const bytes=fs.readFileSync(path.join(cwd,file));
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),header.split(' ')[2],file);
    const errors=[];
    const data=jsonc.parse(bytes.toString('utf8').replace(/^\uFEFF/,''),errors);
    assert.deepEqual(errors,[],file);
    files.set(file,data);
  }
  const observed=new Map(),recipes=new Map();
  for (const [file,doc] of files) {
    const role=roles[file.split('/')[1]];
    if (!role) continue;
    const origin=file.slice('behavior_pack/'.length);
    function observe(raw,data) {
      if (typeof raw!=='string' || !/^(?:minecraft:)?[\w.]+(?::-?\d+)?$/.test(raw)) return;
      if (data!==undefined && data!=='color' && (!Number.isInteger(data) || /:-?\d+$/.test(raw))) return;
      const key=raw+(data===undefined?'':data==='color'?'|color':':'+data);
      const base=key.replace(/^minecraft:/,'').split(':')[0];
      if (common.has(base) && !['dye','boat','chest_boat'].includes(base)) return;
      if (!observed.has(key)) observed.set(key,{raw:key});
      observed.get(key)[role]??=origin;
    }
    function element(row) {
      if (Array.isArray(row)) {row.forEach(element);return;}
      if (role==='recipe') {
        if (typeof row==='string') observe(row);
        else if (row?.item && !row.tag) observe(row.item,row.data);
        return;
      }
      if (!row || typeof row!=='object') return;
      const id=role==='loot' && row.type==='item'?row.name:role==='trade'?row.item:undefined;
      if (id) {
        const data=(row.functions??[]).map(x=>({...x,function:x.function?.replace(/^minecraft:/,'')}))
          .filter(x=>['set_data','set_data_from_color_index'].includes(x.function));
        if (!data.length) observe(id);
        else if (data.length===1 && data[0].function==='set_data_from_color_index') observe(id,'color');
        else if (data.length===1 && data[0].function==='set_data' && Number.isInteger(data[0].data)) observe(id,data[0].data);
      }
      for (const k of ['tiers','groups','trades','wants','gives','choice','pools','entries','children']) if (row[k]) element(row[k]);
    }
    if (role==='recipe') {
      const key=Object.keys(doc).find(k=>k.startsWith('minecraft:recipe_'));
      const body=doc[key];
      assert.ok(body,file);
      recipes.set(path.basename(file,'.json'),body);
      for (const slot of slots) if (!key.endsWith('brewing_mix') || slot==='reagent') element(body[slot]);
      for (const ingredient of Object.values(body.key??{})) element(ingredient);
    } else element(doc);
  }
  const rows=files.get(items).data_items;
  const registered=new Set(rows.map(x=>x.command_name??x.name));
  const metadata=new Map();
  function alias(from,to) {
    if (!from || !to || !registered.has(to)) return;
    const key=from.toLowerCase();
    if (!metadata.has(key)) metadata.set(key,new Set());
    metadata.get(key).add(to);
  }
  for (const row of rows) {
    alias(row.name,row.command_name);
    alias(row.serialization_name,row.command_name);
    if (row.serialization_id?.startsWith('item.')) alias('minecraft:'+row.serialization_id.slice(5),row.command_name);
  }
  for (const row of files.get(blocks).data_items) if (row.serialization_id?.startsWith('tile.'))
    alias('minecraft:'+row.serialization_id.slice(5),row.name);
  for (const [key,row] of observed) {
    const names=metadata.get(key.toLowerCase());
    if (names?.size===1 && !names.has(key)) row.alias=[...names][0];
  }
  // Require matching data, a recipe that identifies its meaning and a
  // same-release target ID. The atlas supplies an independent order check.
  const textures=files.get(atlas).texture_data;
  function variant(id,n,flat,recipe) {
    const raw='minecraft:'+id+':'+n;
    const row=observed.get(raw);
    assert.ok(row?.recipe && recipes.has(recipe) && registered.has('minecraft:'+flat),sample+' '+raw+' '+flat);
    assert.ok(!row.flat || row.flat==='minecraft:'+flat,raw+' is ambiguous');
    row.flat='minecraft:'+flat;
    row.proof='recipes/'+recipe+'.json';
  }
  function verifyDye(n,flat,recipe) {
    const body=recipes.get(recipe);
    const result=body.result;
    assert.ok(result?.item==='minecraft:dye' && result.data===n || body.output==='minecraft:dye:'+n ||
      body.ingredients?.some(x=>x.item==='minecraft:dye' && x.data===n),recipe);
    variant('dye',n,flat,recipe);
  }
  const special=new Map([[0,['ink_sac','black_dye_from_ink_sac']],[2,['green_dye','furnace_cactus']],
    [3,['cocoa_beans','brown_dye_from_cocoa_beans']],[4,['lapis_lazuli','lapis_lazuli']],[15,['bone_meal','bone_meal_from_bone']]]);
  // The 1.20.70 sample only includes a partial atlas. Derive the missing
  // dye names from *all* its dye recipes with the same result data. A
  // conflict or an unregistered result fails generation.
  assert.equal(textures.dye_powder===undefined,version==='1.20.70');
  for (let n=0;n<20;n++) {
    const texture=textures.dye_powder && path.basename(textures.dye_powder.textures[n]);
    if (textures.dye_powder) assert.match(texture,/^dye_powder_/);
    if (special.has(n)) {verifyDye(n,...special.get(n));continue;}
    const matches=[...recipes].filter(([key,doc])=>/^[a-z_]+_dye(?:_from_.*)?$/.test(key) &&
      doc.result?.item==='minecraft:dye' && doc.result.data===n);
    const names=new Set(matches.map(([key])=>key.split('_from_')[0]));
    assert.equal(names.size,1,sample+' dye '+n);
    const [flat]=names;
    if (texture) assert.equal(flat,texture.slice('dye_powder_'.length).replace(/_new$/,'').replace(/^silver$/,'light_gray')+'_dye');
    verifyDye(n,flat,matches[0][0]);
  }
  for (let n=0;n<8;n++) {
    // 1.20.60 omits bamboo in both atlas arrays. The same release names
    // both rafts in its recipe identifiers and gives the aux pair in the
    // chest recipe. Do not obtain missing texture slots from a later tag.
    const raft=version==='1.20.60' && n===7;
    if (raft) {
      assert.equal(textures.chest_boat.textures.length,7);
      assert.equal(textures.boat.textures.length,7);
      assert.equal(recipes.get('bamboo_raft')?.result?.item,'minecraft:bamboo_raft');
      assert.equal(recipes.get('bamboo_chest_raft')?.description?.identifier,'minecraft:bamboo_chest_raft');
    }
    const chest=raft?'bamboo_chest_raft':path.basename(textures.chest_boat.textures[n]);
    const boat=raft?'bamboo_raft':path.basename(textures.boat.textures[n]).replace(/^boat_(.+)$/,'$1_boat').replace(/^darkoak_/,'dark_oak_');
    assert.equal(chest.replace('_chest_','_'),boat);
    const recipe=n===0?'chest_boat':chest;
    const body=recipes.get(recipe);
    assert.ok(body.ingredients.some(x=>x.item==='minecraft:boat' && x.data===n) &&
      body.result?.item==='minecraft:chest_boat' && body.result.data===n,recipe);
    variant('boat',n,boat,recipe);
    variant('chest_boat',n,chest,recipe);
  }
  const data=[...observed.values()].sort((a,b)=>a.raw<b.raw?-1:a.raw>b.raw?1:0);
  profiles[version]=data.map(intern);
  console.log(version,data.length,'forms',data.filter(x=>x.alias).length,'aliases',data.filter(x=>x.flat).length,'verified variants');
}
const output=JSON.stringify({profiles,entries})+'\n';
const file=path.join(root,'electron/platforms/bedrock/compatibility/stackEvidence.json');
if (process.argv.includes('--check')) assert.equal(fs.readFileSync(file,'utf8'),output,'Regenerate stackEvidence.json');
else fs.writeFileSync(file,output);
