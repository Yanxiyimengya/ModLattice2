import {dimensionInfo,dimensionTerrain,validateTerrain} from '../native/dimension';
import {terrainRefs} from '../../../worldgen/terrain';
import {javaTerrain,knownBiome} from '../../java/worldgen';
import {readShared,type JsonObject,type ResourceRecord} from '../../../kernel';
import {applies,platformKind,creativeTab,tabs,type Families,type JavaVersion,type Loader,type PortableItem} from '../../../application/itemTargets';
import {storageOf} from '../../../application/blockComponents';
import {documentJson} from '../bedrock';
import {checkPng,isObject,textOf} from '../schema';
import type {Index} from './codec';
import type {Row} from './schema';
import {failure} from '../../../i18n';
import {faceAtlas} from './faceAtlas';
import {PNG} from 'pngjs';
import {playback} from './playback';
import {miningField,miningSeconds} from '../blocks/mining';
import {blockBoxes,fullBlockBox,portableBlockIssue} from './portableBlock';
import {portableLoot} from './portableLoot';
import {bakeRig} from './rig';
import {motionProgram} from './motion';
import {effectMaterials} from '../entities/schema';
import {projectScripts} from './isolation';
import {emitFunctions} from './scriptFunctions';
import {compileBundle} from './scriptBundle';
import {authoringFiles} from './mounts';

export const particleTextureIssue='particle_effect.description.basic_render_parameters.texture requires a linked standalone PNG on Java';
export function category(record:ResourceRecord,body:JsonObject,food=false){
  const desc=body.description;
  const auto=creativeTab(isObject(desc)&&isObject(desc.menu_category)?desc.menu_category.category:undefined,record.kind,food);
  return tabs.find(k=>k!=='auto'&&k===record.properties.javaTab)??auto;
}

// A blank entity remains visible while its artwork is being authored. Generate
// the neutral box in the Java export only, without creating project assets.
function blankEntity(width:number,height:number,fail:(field:string)=>never){
  const w=Math.max(1,Math.round(width*16)),h=Math.max(1,Math.round(height*16));
  const texture=new PNG({width:w*4,height:h+w});
  texture.data.fill(Buffer.from([156,178,181,255]));
  const rig=bakeRig({'minecraft:geometry':[{
    description:{texture_width:texture.width,texture_height:texture.height},
    bones:[{name:'root',cubes:[{origin:[-w/2,0,-w/2],size:[w,h,w],uv:[0,0]}]}]
  }]},undefined,fail);
  return {rig,texture:PNG.sync.write(texture)};
}

export function families(namespace:string,index:Index,render:(row:Row)=>Uint8Array,resources:ResourceRecord[],
  byKey:Map<string,PortableItem>,loader:Loader,allowed:Set<string>,mc?:JavaVersion):Families {
  const result:Families={blocks:[],entities:[],particles:[],trades:[],files:{},labels:{}};
  const data='data/'+namespace+'/',assets='assets/'+namespace+'/';
  const put=(file:string,value:unknown)=>{
    if(Object.hasOwn(result.files,file))throw failure('errors.idTaken');
    result.files[file]=Buffer.from(JSON.stringify(value));
  };
  const claimed=new Set<string>();
  const scripts=new Set([...index.files.values()].filter(r=>r.record.kind==='script'&&r.record.properties.scope!==undefined&&!applies(r.record,loader))
    .map(r=>r.path.replace(/\.ts$/,'.js')));
  // Event subscriptions must not depend on randomly assigned resource UUIDs.
  const subscriptions=new Map<string,{text:string;priority:number;scope:string}>();
  let workspace:ReturnType<typeof authoringFiles>|undefined;
  for(const record of resources){
    const kind=platformKind(record.kind);
    if(['texture','model','item','recipe'].includes(kind))continue;
    const row=index.owners.get(record.id);
    const fail=(field:string):never=>{throw failure('studio.sharedInvalid',{id:record.key??row?.path??record.name,field});};
    function requireRow(id:string,expected?:string):Row {
      const entry=index.owners.get(id);
      if(!entry||expected&&platformKind(entry.record.kind)!==expected||(entry.record.properties.scope!==undefined||expected==='loot'||expected==='biome')&&!applies(entry.record,loader))
        return fail(expected??'binding');
      return entry;
    }
    const ref=(role:string)=>record.references.find(r=>r.role==='java/'+role)?.target;
    function link(role:string){
      const id=ref(role);
      return id?requireRow(id,role):undefined;
    }
    const obj=(v:unknown,field='components'):JsonObject=>isObject(v)?v:fail(field);
    const array=(v:unknown,field:string)=>Array.isArray(v)?v:fail(field);
    function number(v:unknown,low:number,high:number,key:string,int=false){
      if(typeof v!=='number'||!Number.isFinite(v)||v<low||v>high||int&&!Number.isInteger(v))return fail(key);
      return v;
    }
    const count=(v:unknown,limit=64)=>number(v??1,1,limit,'count',true);
    const value=(v:unknown)=>isObject(v)?v.value:v;
    const json=(r:Row)=>obj(documentJson(r.path,textOf(render(r))),r.path);
    const bitmap=(r:Row)=>{const png=render(r);checkPng(png,r.path);return png;};
    const item=(v:unknown)=>typeof v==='string'&&(allowed.has(v)||byKey.has(v))?v:fail('item '+String(v));
    if(!row)return fail('projection');
    if(kind==='script'){
      workspace??=authoringFiles(index);
      subscriptions.set(workspace.path(row.path)??row.path,{text:projectScripts(textOf(render(row)),row.path,scripts),
        scope:String(record.properties.scope??'common'),priority:record.properties.scope==='common'?0:record.properties.loaders?2:1});
      continue;
    }
    const source=json(row);
    if(kind==='animation'){
      if(isObject(source.animations))for(const [clip,def] of Object.entries(source.animations)){
        if(!clip.startsWith('animation.'+namespace+'.player.'))continue;
        const ids=new Map(['head','body','rightarm','leftarm','rightleg','leftleg'].map((name,i)=>[name,{id:i+1}]));
        const poses=result.poses??={};
        if(Object.hasOwn(poses,clip))fail('duplicate player animation '+clip);
        poses[clip]=motionProgram(ids,{animations:{[clip]:def}},fail);
      }
      continue;
    }
    const stem=(r:Row)=>r.file.path.split('/').slice(1).join('/').replace(/\.json$/,'');
    const raw=kind==='trade'||kind==='loot'?stem(row):record.key?.startsWith(namespace+':')?record.key.slice(namespace.length+1):'';
    if(!/^[a-z0-9_][a-z0-9_.-]*(\/[a-z0-9_][a-z0-9_.-]*)*$/.test(raw))return fail('identifier');
    const name=raw, id=namespace+':'+name;
    if(claimed.has(kind+'/'+name))return fail('duplicate');
    claimed.add(kind+'/'+name);
    if(kind==='trade'){
      const tiers=array(source.tiers,'tiers');
      if(!tiers.length||tiers.length>5)fail('tiers');
      tiers.forEach((tier,i)=>{
        const trades=array(obj(tier).trades,'tiers.trades');
        if(!trades.length)fail('trades');
        for(const trade of trades){
          const v=obj(trade),buy=array(v.wants,'wants'),sell=array(v.gives,'gives');
          if(buy.length!==1||sell.length!==1)fail('one input / one result');
          const a=obj(buy[0]),b=obj(sell[0]);
          if([a,b].some(x=>Object.keys(x).some(k=>!['item','quantity','price_multiplier'].includes(k))))fail('trade functions');
          result.trades.push({name,level:i+1,buy:item(a.item),price:count(a.quantity),sell:item(b.item),
            count:count(b.quantity),uses:count(v.max_uses??12,32767)});
        }
      });
      continue;
    }
    if(kind==='loot'){
      put(data+'loot_table/'+name+'.json',portableLoot(source,item,fail));
      continue;
    }
    const body=obj(source[kind==='particle'?'particle_effect':'minecraft:'+kind],kind);
    const c=obj(body.components??{});
    if(kind==='block'){
      if(byKey.has(id))fail('block item collision');
      const issue=portableBlockIssue(body);
      if(issue)fail(issue);
      const collision=blockBoxes(c['minecraft:collision_box'],'collision',fail);
      const selection=blockBoxes(c['minecraft:selection_box'],'selection',fail);
      const material=obj(obj(c['minecraft:material_instances']??{})['*']??{});
      const renderLayer=material.render_method==='blend'?'translucent':material.render_method==='alpha_test'?'cutout':'solid';
      const color=c['minecraft:map_color'];
      const rgb=isObject(color)?color.color:color;
      const mapColor=rgb===undefined?undefined:typeof rgb==='string'&&/^#[a-f0-9]{6}$/i.test(rgb)?parseInt(rgb.slice(1),16):
        Array.isArray(rgb)&&rgb.length===3?rgb.reduce<number>((n,x)=>n*256+number(x,0,255,'minecraft:map_color',true),0):fail('minecraft:map_color');
      const strength=c['minecraft:destructible_by_mining'];
      const timeKey=miningField(source.format_version);
      const mining=isObject(strength)?miningSeconds(strength[timeKey],source.format_version)??fail(timeKey):strength===false?-1:1;
      const light=number(c['minecraft:light_emission']??0,0,15,'light',true);
      const explosion=c['minecraft:destructible_by_explosion'];
      const resistance=explosion===false?3600000:isObject(explosion)?explosion.explosion_resistance:undefined;
      const slipperiness=1-number(value(c['minecraft:friction'])??0.4,0,1,'minecraft:friction');
      const texture=link('texture')??record.references.filter(r=>index.records.get(r.target)?.kind==='texture')
        .map(r=>requireRow(r.target,'texture'))[0];
      if(material.texture&&!texture)fail('minecraft:material_instances.*.texture');
      const layer=texture?id.replace(':',':block/'):'minecraft:block/stone';
      if(texture)result.files[assets+'textures/block/'+name+'.png']=bitmap(texture);
      const model=namespace+':block/'+name;
      put(assets+'blockstates/'+name+'.json',{variants:{'':{model}}});
      const shade=material.face_dimming!==false;
      const ambientocclusion=material.ambient_occlusion!==0;
      const faces=Object.fromEntries(['up','down','north','south','east','west'].map(side=>[side,{texture:'#all',cullface:side}]));
      put(assets+'models/block/'+name+'.json',{ambientocclusion,textures:{all:layer,particle:layer},
        ...loader==='fabric'?{}:{render_type:'minecraft:'+renderLayer},
        ...(shade?{parent:'minecraft:block/cube_all'}:{elements:[{from:[0,0,0],to:[16,16,16],shade,faces}]})});
      put(assets+'items/'+name+'.json',{model:{type:'minecraft:model',model}});
      const drop=record.references.find(r=>r.role==='loot/minecraft:block/components/minecraft:loot');
      const loot=link('loot')??(drop&&requireRow(drop.target,'loot'));
      if(c['minecraft:loot']&&!loot)fail('minecraft:loot');
      if(!loot||stem(loot)!=='blocks/'+name)put(data+'loot_table/blocks/'+name+'.json',{type:'minecraft:block',pools:[{rolls:1,entries:[loot?
        {type:'minecraft:loot_table',value:namespace+':'+stem(loot)}:{type:'minecraft:item',name:id}]}]});
      const hardness=number(mining,-1,3600,'strength');
      result.blocks.push({name,storage:storageOf(c,fail),strength:hardness,light,tab:category(record,body),collision,selection,slipperiness,
        resistance:number(resistance??Math.max(0,hardness),0,3600000,'explosion_resistance'),
        occludes:fullBlockBox(collision)&&renderLayer==='solid',layer:renderLayer,mapColor});
      result.labels['block.'+namespace+'.'+name]=name;
    }else if(kind==='entity'){
      const size=obj(c['minecraft:collision_box']??{}),health=c['minecraft:health'];
      const model=link('model'),texture=link('texture'),animation=link('animation');
      if(!!model!==!!texture||animation&&!model)return fail('model + texture');
      const mesh=model&&json(model),packed=new WeakSet<JsonObject>();
      if(texture&&mesh)result.files[assets+'textures/entity/'+name+'.png']=faceAtlas(mesh,bitmap(texture),fail,packed);
      const animated=animation&&json(animation);
      const graph=animated&&animation?playback(index.files.values(),json,animation.file.member,id,animated,
        record.properties.scope==='java'?record.properties.motionConfig:undefined,fail):undefined;
      let rig=mesh?bakeRig(mesh,animated,fail,graph,packed):undefined;
      const family=c['minecraft:type_family'];
      if(isObject(family)&&Array.isArray(family.family)&&family.family.includes('modlattice_effect')){
        if(!rig)return fail('effect requires model + texture (artwork_import with target)');
        const props=obj(obj(body.description).properties,'effect properties');
        const material=obj(props['modlattice:material']).default;
        const radius=number(obj(props['modlattice:radius']).default,1,64,'radius',true);
        const ticks=Math.round(number(obj(c['minecraft:timer']).time,.05,600,'lifetime')*20);
        if(!effectMaterials.some(m=>m===material))fail('effect material');
        result.entities.push({name,rig,effect:{ticks,radius:Math.max(radius,rig.radius),material}});
        result.labels['entity.'+namespace+'.'+name]=name;
        continue;
      }
      const attack=c['minecraft:behavior.melee_attack']??c['minecraft:behavior.delayed_attack'];
      const targeting=c['minecraft:behavior.nearest_attackable_target'];
      const types=isObject(targeting)?targeting.entity_types:undefined;
      const players=Array.isArray(types)&&types.some(entry=>{
        const f=isObject(entry)?entry.filters:undefined;
        return isObject(f)&&f.test==='is_family'&&f.subject==='other'&&f.value==='player'&&
          (f.operator===undefined||f.operator==='=='||f.operator==='equals');
      });
      const damage=c['minecraft:attack'];
      const melee=isObject(attack)?{players,retaliate:!!c['minecraft:behavior.hurt_by_target'],
        speed:number(attack.speed_multiplier??1,0,10,'melee speed'),
        damage:isObject(damage)&&typeof damage.damage==='number'?number(damage.damage,0,2048,'attack damage'):1}:undefined;
      const spawnEgg=isObject(body.description)&&body.description.is_spawnable===true?name+'_spawn_egg':undefined;
      if(spawnEgg){
        if(byKey.has(namespace+':'+spawnEgg)||allowed.has(namespace+':'+spawnEgg))return fail('spawn egg item collision');
        put(assets+'items/'+spawnEgg+'.json',{model:{type:'minecraft:model',model:'minecraft:item/template_spawn_egg',
          tints:[-13863576,-4199723].map(value=>({type:'minecraft:constant',value}))}});
        result.labels['item.'+namespace+'.'+spawnEgg]=name.replaceAll('_',' ')+' Spawn Egg';
      }
      const width=number(size.width??0.9,0.01,32,'width'),height=number(size.height??0.9,0.01,32,'height');
      if(!rig){
        const blank=blankEntity(width,height,fail);
        rig=blank.rig;
        result.files[assets+'textures/entity/'+name+'.png']=blank.texture;
      }
      const stroll=c['minecraft:behavior.random_stroll'],look=c['minecraft:behavior.look_at_player'];
      result.entities.push({name,spawnEgg,width,height,
        ...(isObject(c['minecraft:behavior.float'])?{float:true}:{}),
        ...(isObject(stroll)?{stroll:number(stroll.speed_multiplier??1,0,10,'stroll speed')}:{}),
        ...(isObject(look)?{look:number(look.look_distance??6,0,128,'look distance')}:{}),
        health:number(readShared(record,'entity','maxHealth')??(isObject(health)?health.max??health.value:health)??10,1,1024,'health'),
        speed:number(readShared(record,'entity','movementSpeed')??value(c['minecraft:movement'])??(melee||c['minecraft:navigation.walk']||c['minecraft:behavior.random_stroll']?0.25:0),0,4,'movement'),melee,rig});
      result.labels['entity.'+namespace+'.'+name]=name;
      const loot=link('loot');
      if(loot&&stem(loot)!=='entities/'+name)put(data+'loot_table/entities/'+name+'.json',{type:'minecraft:entity',pools:[{rolls:1,
        entries:[{type:'minecraft:loot_table',value:namespace+':'+stem(loot)}]}]});
    }else if(kind==='particle'){
      const binding=record.references.find(r=>r.role.startsWith('texture/'));
      const texture=link('texture')??(binding?requireRow(binding.target,'texture'):undefined);
      if(!texture)return fail(particleTextureIssue);
      result.files[assets+'textures/particle/'+name+'.png']=bitmap(texture);
      put(assets+'particles/'+name+'.json',{textures:[id]});
      const tint=readShared(record,'particle','color')??obj(c['minecraft:particle_appearance_tinting']??{}).color??[1,1,1];
      const color=typeof tint==='string'&&/^#[0-9a-f]{6}$/i.test(tint)?parseInt(tint.slice(1),16):
        [0,1,2].reduce((v,k)=>v*256+Math.round(number(array(tint,'color')[k],0,1,'color')*255),0);
      const age=readShared(record,'particle','lifetime')??obj(c['minecraft:particle_lifetime_expression']??{}).max_lifetime;
      result.particles.push({name,life:Math.round(number(age??1,0.05,120,'lifetime')*20),color});
    }else if(kind==='biome'){
      const climate=obj(c['minecraft:climate']??{});
      const temperature=number(climate.temperature??0.8,-2,2,'temperature');
      if(temperature>0.1&&temperature<0.2)fail('0.1 < temperature < 0.2');
      const downfall=number(climate.downfall??0.4,0,1,'downfall');
      put(data+'worldgen/biome/'+name+'.json',{has_precipitation:downfall>0,temperature,downfall,
        effects:{sky_color:7907327,fog_color:12638463,water_color:4159204,water_fog_color:329011},
        spawners:{},spawn_costs:{},features:[],carvers:[]});
    }else if(kind==='dimension'){
      const generation=obj(c['minecraft:generation']??{});
      if(generation.generator_type!=='void')fail('generator_type');
      const height=obj(c['minecraft:dimension_height']??{});
      const min_y=number(height.min_y??-64,-512,320,'min_y',true);
      const range=number(height.height_range??384,16,1024,'height_range',true);
      if(min_y%16||range%16||min_y+range>512)fail('dimension_height');
      const config=dimensionTerrain(source);
      validateTerrain(source,String(record.properties.scope));
      const biome=link('biome')?.record.key??dimensionInfo(source).biome??(config?'minecraft:plains':'minecraft:the_void');
      const has=(kind:string,id:string)=>resources.some(r=>platformKind(r.kind)===kind&&r.key===id);
      if(!knownBiome(biome)&&!has('biome',biome))fail(biome);
      for(const r of config?terrainRefs(config):[])
        if(!r.id.startsWith('minecraft:')&&!has(r.kind,r.id))fail(r.path.join('.')+' '+r.id);
      const {type,generator}=javaTerrain(config,min_y,range,biome);
      put(data+'dimension_type/'+name+'.json',type);
      put(data+'dimension/'+name+'.json',{type:id,generator});
    }else fail(kind);
  }
  const keys=(kind:string)=>new Set(resources.flatMap(r=>platformKind(r.kind)===kind&&r.key?[r.key]:[]));
  const blocks=keys('block'),entities=keys('entity'),items=new Set([...byKey.keys(),...blocks]);
  const {rules,scripts:programs}=compileBundle(subscriptions,byKey,{blocks,particles:keys('particle'),entities,items},loader,
    (path,field)=>{throw failure('studio.sharedInvalid',{id:path,field});},mc);
  if(programs.length)result.scripts=programs;
  for(const program of programs)for(const key of program.keys??[])
    result.labels['key.modlattice.'+namespace+'.'+key.id.replace(':','/')]=key.label;
  emitFunctions(namespace,rules,result.files);
  return result;
}
