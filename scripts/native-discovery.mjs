// Rebuild from unpacked retail tags. A sample occurrence is evidence, never permission to emit it.
import {projectFields} from './native-fields.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {parse} from 'jsonc-parser';
import assert from 'node:assert/strict';
const base=process.argv.slice(2).find(s=>!s.startsWith('--'))??'.cache/native-research/samples';
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const releases=json('electron/platforms/bedrock/compatibility/releases.json');
const versions=Object.keys(releases);
const ids={},forms=[],profiles={},filters={},minimal=new Set();
const names=['entity','filter','event','block','blockEvent','item','particle','spawn','biome','clientBiome','lootCondition','lootFunction','tradeFunction'];
for(const name of names)ids[name]={};
const short=id=>id.replace(/^minecraft:/,'');
const compare=(a,b)=>a.localeCompare(b,'en',{numeric:true});
const schemas={
  entity:['server/entity','Entity component definitions'],block:['server/block_components','Block Components'],
  item:['server/item','Item Components'],particle:['client/particles','particle_effect component'],
  spawn:['server/spawn','Spawn BiomeConditions'],biome:['server/biome','Biome Components'],
  clientBiome:['client/biome','Client Biome Components']
};
const intern=new Map();
function project(file,def){
  if(!def.$ref)return;
  const source=path.resolve(path.dirname(file),decodeURIComponent(def.$ref));
  const s=json(source);
  if(s.type!=='object'||s.oneOf||s.anyOf)return;
  const fields={},complex=[];
  for(const [k,f] of Object.entries(s.properties??{})){
    const ref=f.$ref&&json(path.resolve(path.dirname(source),decodeURIComponent(f.$ref)));
    const type=f.type??ref?.type,values=f.enum??ref?.enum;
    if(values?.length>64||f.deprecated||f.anyOf||f.oneOf||!['number','integer','boolean','string'].includes(type)||
      (type==='string'&&!values)||values?.some(v=>typeof v!=='string')||f.pattern){
      complex.push(k);continue;
    }
    const initial=typeof f.default==='number'?Number(f.default.toPrecision(7)):f.default;
    fields[k]={type,initial,values,min:f.minimum??ref?.minimum,max:f.maximum??ref?.maximum,gt:f.exclusiveMinimum,lt:f.exclusiveMaximum};
  }
  const shape={format:s['x-format-version'],fields,complex,required:s.required??[],deprecated:def.deprecated||s.deprecated||undefined};
  const key=JSON.stringify(shape);
  if(!intern.has(key)){intern.set(key,forms.length);forms.push(shape);}
  return intern.get(key);
}
for(const [index,version] of versions.entries()){
  const root=path.join(base,releases[version].sample),bit=2**index;
  const note=(kind,id)=>{
    if(!id)return;
    const key=short(id).split(' ')[0];
    if(/^[\w.]+$/.test(key))ids[kind][key]=(ids[kind][key]??0)|bit;
  };
  const html=fs.readFileSync(path.join(root,'documentation/Entities.html'),'utf8');
  for(const [,id] of html.matchAll(/id="(minecraft:[\w.]+)/g))note('entity',id);
  const section=html.slice(html.indexOf('id="Filters"'),html.indexOf('id="Server Entity Documentation"'));
  for(const [,id] of section.matchAll(/<h1><p id="([\w]+)"/g))note('filter',id);
  const docs=name=>{
    const file=path.join(root,'metadata/doc_modules',name+'.json');
    return fs.existsSync(file)?json(file).nodes:[];
  };
  for(const test of docs('entities').find(n=>n.name==='Filters')?.nodes??[]){
    const value=test.nodes?.find(n=>n.name==='value');
    filters[test.name]={type:value?.type,values:value?.nodes?.map(n=>n.name).filter(Boolean),
      domain:test.nodes?.some(n=>n.name==='domain')||undefined};
  }
  for(const group of docs('blocks')[0]?.nodes??[]){
    for(const node of group.nodes??[]){
      if(group.name==='Block Event Responses')note('blockEvent',node.name);
      else if(node.name?.startsWith('minecraft:'))note('block',node.name);
    }
  }
  for(const [kind,[sub,file]] of Object.entries(schemas)){
    const folder=path.join(root,'metadata/json_schemas',sub);
    if(!fs.existsSync(folder))continue;
    const formats=fs.readdirSync(folder).filter(v=>/^1\.\d+\.\d+$/.test(v)&&fs.existsSync(path.join(folder,v,file+'.json'))).sort(compare);
    for(const format of formats){
      const from=path.join(folder,format,file+'.json');
      const shapes={};
      for(const [key,def] of Object.entries(json(from).properties??{})){
        if(!key.startsWith('minecraft:'))continue;
        note(kind,key);
        if(kind!=='entity')continue;
        const id=project(from,def);
        if(id!==undefined)shapes[short(key)]=id;
      }
      if(Object.keys(shapes).length){
        const rows=profiles[version]??={};
        rows[format]=shapes;
      }
    }
  }
  function visit(folder,fn){
    const p=path.join(root,'behavior_pack',folder);
    if(fs.existsSync(p))for(const f of fs.readdirSync(p,{recursive:true}).sort()){
      if(f.endsWith('.json'))fn(parse(fs.readFileSync(path.join(p,f),'utf8')));
    }
  }
  visit('entities',doc=>{
    const body=doc?.['minecraft:entity'];
    if(!body)return;
    for(const group of [body.components,...Object.values(body.component_groups??{})]){
      for(const [id,value] of Object.entries(group??{})){
        if(!id.startsWith('minecraft:')||id.startsWith('minecraft:memory_')&&id.split('.').length>2)continue;
        note('entity',id);
        if(index===versions.length-1&&value&&typeof value==='object'&&!Array.isArray(value)&&
          Object.keys(value).every(k=>k==='priority'&&id.startsWith('minecraft:behavior.')))minimal.add(short(id));
      }
    }
  });
  for(const folder of ['loot_tables','trading'])visit(folder,function walk(v){
    if(!v||typeof v!=='object')return;
    if(typeof v.function==='string')note(folder==='trading'?'tradeFunction':'lootFunction',v.function);
    if(folder==='loot_tables'&&typeof v.condition==='string')note('lootCondition',v.condition);
    for(const child of Object.values(v))walk(child);
  });
  const events=path.join(root,'documentation/Entity Events.html');
  for(const name of ['sequence','randomize','add','remove','trigger','set_property'])note('event',name);
  if(fs.existsSync(events)&&fs.readFileSync(events,'utf8').includes('queue_command'))note('event','queue_command');
}
// Older retail item documents and Holiday Creator Features may be absent from modern schemas.
for(const p of json('electron/platforms/bedrock/items/schema.json').profiles)
  for(const id of Object.keys(p.fields))ids.item[id]??=0;
ids.block.custom_components??=0;
// Creator's Loot and Trade Table Functions / Conditions also document operations
// which need not be used by the vanilla packs. Zero means no tag evidence.
for(const op of 'enchant_book_for_trading enchant_with_levels enchant_randomly enchant_random_gear specific_enchants random_dye random_aux_value random_block_state set_potion exploration_map trader_material_type set_name set_lore set_damage set_data set_count set_actor_id set_data_from_color_index set_book_contents set_banner_details set_stew_effect set_ominous_bottle_amplifier set_armor_trim fill_container'.split(' ')){
  ids.lootFunction[op]??=0;
  ids.tradeFunction[op]??=0;
}
ids.lootCondition.match_tool??=0;
for(const kind of names)ids[kind]=Object.fromEntries(Object.entries(ids[kind]).sort(([a],[b])=>a<b?-1:a>b?1:0));
assert(ids.entity.tameable && ids.filter.is_tamed && ids.spawn.herd);
// Share identical format snapshots without inheriting properties between versions.
const snapshots=[],table=new Map();
for(const formats of Object.values(profiles))for(const [format,entries] of Object.entries(formats)){
  const key=JSON.stringify(entries);
  if(!table.has(key)){table.set(key,snapshots.length);snapshots.push(entries);}
  formats[format]=table.get(key);
}
const details=projectFields(path.join(base,releases[versions.at(-1)].sample),schemas,ids);
const out={versions,ids,filters,forms,profiles,snapshots,minimal:[...minimal].sort(),details};
const output='electron/platforms/bedrock/discovery/native.json',text=JSON.stringify(out)+'\n';
if(process.argv.includes('--check'))assert(fs.readFileSync(output,'utf8').replace(/\r\n/g,'\n')===text,'native inventory differs from retail inputs');
else fs.writeFileSync(output,text);
console.log(Object.fromEntries(names.map(k=>[k,Object.keys(ids[k]).length])),forms.length);
