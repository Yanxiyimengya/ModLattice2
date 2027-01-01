import {miningField,miningTicks} from '../blocks/mining';
import type { JSONSchema } from 'vscode-json-languageservice';
import {renderMethods,modernMaterial,maskedTintAllowed,tintMethods} from '../blocks/renderMethods';
import raw from './native.json';
import {atLeast,short} from './native';
import {versionNumber,type Context} from '../compatibility/target';

export interface Property {
  type:string; existing?:boolean; sentinel?:number; initial?:number|boolean|string; values?:string[]; min?:number; max?:number;
  gt?:number; lt?:number; pattern?:string; fields?:Record<string,Property>; required?:string[];
  tuple?:Property[]; item?:Property; minItems?:number; maxItems?:number; map?:Property; keyType?:string;
  choices?:Property[]; format?:string; doc?:boolean; hint?:string;
}
export type ResourceFamily=keyof typeof raw.details;
const table=raw.details as unknown as Record<ResourceFamily,Record<string,Property>>;
const string:Property={type:'string'},item:Property={type:'item'},entity:Property={type:'entity'},block:Property={type:'block'};
const number=(initial:number,min?:number,max?:number):Property=>({type:'number',initial,min,max});
const int=(initial:number,min=0,max?:number):Property=>({type:'integer',initial,min,max});
const bool=(initial:boolean):Property=>({type:'boolean',initial});
const choice=(...values:string[]):Property=>({type:'string',values});
const list=(item:Property,minItems?:number,maxItems?:number):Property=>({type:'array',item,minItems,maxItems});
const union=(...choices:Property[]):Property=>({type:'union',choices});
const object=(fields:Record<string,Property>,required?:string[]):Property=>({type:'object',fields,required});
const map=(keyType:string,map:Property):Property=>({type:'object',keyType,map});
const probability=number(0,0,1),filter:Property={type:'filter'},event:Property={type:'event'};
const response=object({event,target:choice('self','other','baby','parent','player','target','owner'),filters:filter});
const action=union(event,response);
const pair=(field:Property)=>union(list(field,2,2),object({min:field,max:field},['min','max']),field);
const result={result_item:item};
const inheritance=object({
  blend_attributes:bool(true),inherit_tamed:bool(true),combine_parent_colors:bool(false),
  deny_parents_variant:object({chance:probability,min_variant:int(0),max_variant:int(0)}),
  mutation_factor:object({variant:probability,extra_variant:probability,color:probability}),
  random_variant_mutation_interval:pair(int(0)),random_extra_variant_mutation_interval:pair(int(0)),
  parent_centric_attribute_blending:list({type:'component'}),mutation_strategy:choice('random'),
  property_inheritance:map('property',object({})),
  offspring_pairs:map('entity',entity),
});
function ecology(ctx:Context,id:string):Property|undefined{
  const modern=atLeast(ctx,'1.26.0'),returnItem=atLeast(ctx,'1.21.130')?result:{transform_to_item:item};
  if(id==='offspring')return modern?inheritance:undefined;
  if(id==='breedable'){
    const legacy=object({mate_type:entity,baby_type:entity,breed_event:action},['mate_type','baby_type']);
    const environment=object({blocks:union(block,list(block,1)),count:int(1),radius:int(5)},['blocks']);
    return object({
      breed_items:union(list(union(item,object({item,...returnItem},['item'])),1),item),
      breeds_with:modern?map('entity',response):union(legacy,list(legacy,1)),
      require_tame:bool(true),require_full_health:bool(false),allow_sitting:bool(false),
      breed_cooldown:number(60,0),extra_baby_chance:probability,causes_pregnancy:bool(false),
      love_filters:filter,environment_requirements:union(list(environment,1),environment),
      ...modern?{}:{blend_attributes:bool(true),inherit_tamed:bool(true),mutation_factor:inheritance.fields!.mutation_factor,
        deny_parents_variant:inheritance.fields!.deny_parents_variant,...atLeast(ctx,'1.21.60')?{combine_parent_colors:bool(false)}:{}},
    });
  }
  if(id==='ageable')return object({
    duration:{...number(1200,0),sentinel:-1},feed_items:union(item,list(union(item,object({item,growth:probability,...returnItem},['item'])),1)),
    grow_up:action,drop_items:list(item),interact_filters:filter,
    ...atLeast(ctx,'1.26.10')?{pause_growth_items:list(item),reset_growth_items:list(item),pause_growth:action,reset_growth:action}:{}
  });
}
// Both trading and loot use these parameter shapes. Preserve alternate encodings on read.
const operationFields:Record<string,Property>={
  properties:object({on_fire:bool(false)}),
  enchants:list(union(object({id:{type:'string',initial:'unbreaking'},level:union(int(1,1),list(int(1,1),2,2))},['id','level']),string),1),
  enchantments:list(object({name:{type:'string',initial:'unbreaking'},min:int(1,1),max:int(1,1)},['name','min','max']),1),
  patterns:list(object({pattern:{type:'string',initial:'bs'},color:union(int(0,0,15),string)},['pattern','color']),0,6),
  effects:list(object({id:union(int(0),string),duration:int(1)},['id']),1),
  pages:list(union(string,object({text:string,photoname:string})),1),lore:list(string,1),
};
export function operationField(key:string):Property|undefined{
  return Object.hasOwn(operationFields,key)?operationFields[key]:undefined;
}
const attributeNames=['absorption','attack_damage','follow_range','horse.jump_strength','knockback_resistance','lava_movement','luck'];
const corrections:Record<string,Property>={
  max_dropped_ticks:int(10,0),spring_type:choice('dampened','bouncy','quad_dampened'),
  on_damage:response,condition:union(string,bool(true)),
  projectiles:list(object({def:entity,aux_val:int(-1,-1),chance:probability,lose_target:bool(false),filters:filter},['def']),1),
  tame_items:list(union(item,object({item,result_item:item},['item']))),
  randomly_placeable_blocks:list(block),stuck_blocks:list(block),projectile_filter:filter,
  scheduled_events:list(object({filters:filter,event})),on_break:action,
  azimuth_angle:union(number(0),string),elevation_angle:union(number(0),string),reflection_scale:union(number(1),string),
  accepted_items:list(item),reflected_projectiles:list(entity),broadcast_targets:list(string),breakable_blocks:list(block),blocks_to_avoid:list(block),bribe_items:list(item),
  breathe_blocks:list(block),non_breathe_blocks:list(block),excluded_items:list(item),control_items:list(item),
  trust_items:list(item),family:list(string),mob_effects:list(string),look_at_locations:list(string),
  triggers:union(object({filters:filter,event}),list(object({filters:filter,event}))),
  hitboxes:list(object({width:number(1,0),height:number(1,0),pivot:list(number(0),3,3)})),
  slot_drop_chance:list(object({slot:string,drop_chance:probability})),
};
function enrich(s:Property,key='',parent=''):Property{
  if(s.type==='object'&&s.fields?.all_of&&s.fields?.any_of&&s.fields?.none_of)return filter;
  if(s.type==='union'&&s.choices?.some(v=>v.fields?.all_of&&v.fields?.any_of))return filter;
  if(s.type==='opaque')return Object.hasOwn(corrections,key)?corrections[key]:s;
  if(s.type==='string'&&!s.values){
    if(key.endsWith('sound_event')||key==='spawn_event'&&parent==='riders')return string;
    if(key==='def'&&parent==='shooter')return entity;
    if(key==='name'&&['source_container_types','destination_container_types'].includes(parent))return block;
    if(['event','initial_event','on_inside_range','on_outside_range','on_vision_lost_inside_range','on_activate','on_deactivate','on_equip','on_unequip','grow_up','calm_event','tame_event','trust_event','breed_event'].includes(key)||key.endsWith('_event'))return event;
    if(['spawn_entity','baby_type','mate_type','entity_type','into','projectile_def','entity_to_spawn','preferred_actor_type'].includes(key))return entity;
    if(['item','replace_item','spawn_item','result_item','transform_to_item','feed_items','items','repair_items','breed_items'].includes(key))return item;
    if(key==='name'&&parent.endsWith('_material'))return block;
    if(key.endsWith('_material')||key==='non_replaceable_blocks')return block;
    if(['target_blocks','blocks','block_type','eat_block','replace_block','liquid_blocks','breakable_blocks','preferred_blocks','forbidden_blocks','blocks_to_avoid','spawns_on_block_filter','spawns_on_block_prevented_filter'].includes(key))return block;
    if(['loot_table','barter_table','item_table'].includes(key)||key==='table'&&parent==='equipment')return {type:'loot'};
  }
  if(key==='event'&&s.type==='string'&&!s.values)return event;
  const out={...s};
  if(s.type==='object'&&key==='states'&&!s.map&&!s.fields)return map('string',union(int(0,-2147483648),string,bool(false)));
  if(s.fields)out.fields=Object.fromEntries(Object.entries(s.fields).map(([k,v])=>[k,enrich(v,k,key)]));
  if(s.item)out.item=enrich(s.item,key,parent);
  if(s.map)out.map=enrich(s.map,key,parent);
  if(s.choices)out.choices=s.choices.flatMap(f=>{const v=enrich(f,key,parent);return v.choices??[v]});
  return out;
}
// A shipped file can have an older format than the current schema. Expose those spellings only
// on the original values. Never generate obsolete aliases when adding a property.
const observedField=(s:Property):Property=>({...s,existing:true});
const interval=(n:Property)=>object({range_min:n,range_max:n},['range_min','range_max']);
const extend=(a:Property,...b:Property[])=>union(...(a?.choices??(a?[a]:[])),...b);
function retailShapes(id:string,s:Property):Property{
  const f=s.fields;if(!f)return s;
  const old=(key:string,p:Property)=>{if(!Object.hasOwn(f,key))f[key]=observedField(p)};
  const range=(key:string,n=number(0))=>{if(f[key])f[key]=extend(f[key],list(n,2,2),interval(n))};
  const reaction=union(event,object({...response.fields,filter:observedField(string)}));
  for(const key of ['on_leash','on_unleash','triggered_event','calm_event','trust_event','tame_event','on_inside_range','on_outside_range',
      'on_vision_lost_inside_range','on_activate','on_deactivate','default_trigger','attack_cooldown_complete_event','dried_out_event',
      'stopped_drying_out_event','recover_after_dried_out_event','looked_at_event','not_looked_at_event']){
    if(f[key]?.type==='event'||f[key]?.type==='string')f[key]=reaction;
  }
  if(id.startsWith('navigation.')){
    old('using_door_annotation',bool(false));old('can_float',bool(false));
    if(f.blocks_to_avoid)f.blocks_to_avoid=list(union(block,object({name:block},['name']),object({tags:string},['tags'])));
  }
  switch(id){
    case 'angry': old('broadcastAnger',bool(false));old('broadcastRange',number(0));range('sound_interval');break;
    case 'balloonable': f.mass=number(1,0);break;
    case 'attack':range('damage');break;
    case 'behavior.celebrate':range('jump_interval');range('sound_interval');break;
    case 'behavior.celebrate_survive':range('fireworks_interval');break;
    case 'behavior.float_wander':range('float_duration');break;
    case 'behavior.jump_to_block':range('cooldown_range');break;
    case 'behavior.place_block':for(const name of ['xz_range','y_range'])f[name]=extend(f[name],observedField(int(0,-2147483648)));break;
    case 'behavior.random_fly':old('avoid_damage_blocks',bool(false));old('y_offset',number(0));break;
    case 'behavior.random_hover':range('hover_height');break;
    case 'behavior.random_look_around':old('look_distance',number(8,0));break;
    case 'behavior.ranged_attack':
      for(const name of ['attack_radius','attack_interval_min','attack_interval_max'])old(name,number(1,0));break;
    case 'behavior.tempt':range('sound_interval');break;
    case 'breathable':old('suffocateTime',int(0,-1));old('totalSupply',int(15));break;
    case 'dweller':old('preferred_profession',string);break;
    case 'economy_trade_table':range('cured_discount');range('max_cured_discount');break;
    case 'equip_item':old('can_wear_armor',bool(false));f.excluded_items=list(union(item,object({item,tags:string})));break;
    case 'equippable':if(f.slots?.item?.fields)Object.assign(f.slots.item.fields,{on_equip:reaction,on_unequip:reaction});break;
    case 'explode':f.fuse_length=extend(f.fuse_length,interval(number(4,0)));break;
    case 'follow_range':return union(s,observedField(number(16,0)));
    case 'giveable':{
      const give=object({cooldown:number(3,0),items:list(item,1),on_give:reaction},['items']);
      f.triggers=union(give,list(give,1));break;
    }
    case 'health':case 'horse.jump_strength':case 'movement':case 'underwater_movement':
      f.value=extend(f.value,interval(number(1,0)));break;
    case 'interact':{
      const row=f.interactions?.item;
      if(row?.fields){row.fields.play_sounds=extend(row.fields.play_sounds,string);f.interactions=union(list(row,1),row)}
      break;
    }
    case 'item_controllable':f.control_items=union(list(item,1),item);break;
    case 'looked_at':
      f.look_at_locations=list(union(string,object({location:choice('head','body','feet'),vertical_offset:number(0)},['location'])));
      f.set_target=extend(f.set_target,observedField(choice('once_and_keep_scanning','never','once_and_stop_scanning')));break;
    case 'movement.jump':range('jump_delay');break;
    case 'nameable':f.default_trigger=reaction;
      f.name_actions=list(object({name_filter:string,on_named:reaction},['name_filter','on_named']));break;
    case 'spawn_entity':
      for(const row of f.entities?.choices??[]){const fields=(row.item??row).fields;if(fields)fields.spawn_item_event=reaction}
      break;
    case 'tameable':f.tame_items=extend(f.tame_items,item);break;
    case 'timer':f.time=extend(f.time,number(1,0),list(number(1,0),2,2));break;
    case 'transformation':f.delay=extend(f.delay,number(0,0));for(const name of ['begin_transform_sound','transformation_sound'])f[name]=extend(f[name],string);
  }
  return s;
}
const cache=new Map<string,Property>();
export function properties(ctx:Context,kind:ResourceFamily,key:string):Property|undefined{
  const id=short(key);
  if(kind==='entity'&&['breedable','ageable','offspring'].includes(id))return ecology(ctx,id);
  if(kind==='entity'&&['behavior.breed','behavior.follow_parent'].includes(id)&&
    (ctx.version!=='1.26.70'||ctx.format!=='1.26.70'))return object({priority:int(4),speed_multiplier:number(1,0)});
  if(kind==='spawn'){
    if(versionNumber(ctx.version)<versionNumber('1.21.50'))return;
  }else if(kind==='biome'||kind==='clientBiome'){
    const profile=table[kind][id];
    if(!profile||ctx.version!=='1.26.70'||!ctx.format||versionNumber(ctx.format)<versionNumber(profile.format??'1.26.70')||
      versionNumber(ctx.format)>versionNumber(ctx.version))return;
  }else if(ctx.version!=='1.26.70'||ctx.format!=='1.26.70')return;
  const tag=kind+'/'+id;
  const cached=cache.get(tag);if(cached)return cached;
  let s=Object.hasOwn(table[kind],id)?table[kind][id]:undefined;
  if(kind==='entity'){
    if(id==='health')s=object({value:number(20,0),max:int(20)});
    if(['movement','underwater_movement'].includes(id))s=object({value:number(0.1,0),max:number(1,0)});
    if(id==='movement.dolphin')s=object({});
    if(id==='behavior.enderman_leave_block'||id==='behavior.enderman_take_block')s=object({priority:int(5)});
    if(id==='rideable'&&s?.fields?.seats?.item){
      const seats=s.fields.seats,seat=seats.item!;
      const position=union(list(number(0),3,3),object({x:number(0),y:number(0),z:number(0)}));
      const row=object({...seat.fields,position});
      s={...s,fields:{...s.fields,controlling_seat:int(0),seat_count:int(1,1),seats:union(list(row,1),row)}};
    }
    if(id==='addrider'&&s?.fields?.riders?.item?.fields){
      s={...s,fields:{...s.fields,riders:{...s.fields.riders,minItems:1,item:object({...s.fields.riders.item.fields,spawn_event:string},['entity_type'])}}};
    }
    if(id==='damage_sensor'&&s?.fields?.triggers?.item?.fields){
      const row=object({...s.fields.triggers.item.fields,on_damage:response,deals_damage:union(choice('yes','no','no_but_side_effects_apply','no_but_entity_effects_apply'),bool(true))});
      s={...s,fields:{...s.fields,triggers:union(list(row,1),row)}};
    }
    if(id==='behavior.send_event'||id==='behavior.summon_entity'){
      const sends=id==='behavior.send_event',key=sends?'event_choices':'summon_choices',row=s?.fields?.[key]?.item;
      const part=row?.fields?.sequence?.item;
      if(s?.fields&&row?.fields&&part?.fields){
        // Event targets are other actors, never present a local entity-event picker here.
        const step=sends?object({...part.fields,event:{type:'string',initial:'wololo',pattern:'^\\S+$'}},['event']):
          object({...part.fields,entity_type:{type:'entity',initial:'minecraft:evocation_fang'},num_entities_spawned:int(1,1)},['entity_type']);
        s={...s,fields:{...s.fields,[key]:list(object({...row.fields,weight:number(1,0),sequence:list(step,1)},['sequence','weight']),1)}};
      }
    }
    if(id==='explode'&&s?.fields)s={...s,fields:{...s.fields,power:number(1,0),fuse_length:union(number(4,0),list(number(4,0),2,2))}};
    if(['air_drag_modifier','friction_modifier','bounciness'].includes(id))s=object({value:number(id==='bounciness'?0:1,0)});
    if(['spawn_egg_interaction','balloonable'].includes(id))s=object({});
    // The samples also use object ranges, scalar effect names and event responses where
    // the documentation snapshot only declares a scalar or the plural representation.
    if(id==='celebrate_hunt'&&s?.fields){
      const {celeberation_targets,...fields}=s.fields;
      s={...s,fields:{...fields,celebration_targets:filter,sound_interval:union(fields.sound_interval,
        object({range_min:number(2),range_max:number(5)},['range_min','range_max']))}};
    }
    if(id==='genetics'){
      const allele=union(int(1,-1),object({range_min:int(1),range_max:int(100)},['range_min','range_max']));
      const variant=object({main_allele:allele,both_allele:allele,either_allele:allele,hidden_allele:allele,birth_event:action});
      const gene=object({name:string,allele_range:allele,genetic_variants:list(variant,1),mutation_rate:number(-1,-1,1),use_simplified_breeding:bool(false)},['name']);
      s=object({mutation_rate:number(0.03125,0,1),genes:list(gene,1)});
    }
    if(id==='peek')s=object({on_close:action,on_open:action,on_target_open:action});
    if(id==='ravager_blocked'&&s?.fields)s={...s,fields:{...s.fields,reaction_choices:list(object({weight:int(1,1),value:action}),1)}};
    if(id==='spell_effects'&&s?.fields)s={...s,fields:{...s.fields,remove_effects:union(list(string),string)}};
    if(id==='addrider'&&s?.fields)s={...s,fields:{...s.fields,entity_type:entity,spawn_event:string}};
    if(id==='dweller')s=object({dwelling_type:choice('village'),dweller_role:choice('passive','inhabitant','defender','hostile'),
      update_interval_base:int(60),update_interval_variant:int(40),can_find_poi:bool(false),can_migrate:bool(true),first_founding_reward:int(0)});
    if(id==='scheduler'&&s)s=object({min_delay_secs:number(0,0),max_delay_secs:number(0,0),scheduled_events:list(object({filters:filter,event},['event']),1)});
    if(id==='spawn_entity'&&s?.fields){
      const row=object(s.fields);
      s=object({entities:union(row,list(row,1))});
    }
    if(id==='block_sensor')s=object({sensor_radius:number(16,0),sources:filter,
      on_break:list(object({block_list:list(block,1),on_block_broken:event},['block_list','on_block_broken']),1)});
    if(id==='inside_block_notifier')s=object({block_list:list(object({block:union(block,object({name:block,states:map('string',union(string,bool(false),int(0)))},['name'])),
      entered_block_event:action,exited_block_event:action},['block']),1)});
    if(id==='entity_sensor'&&s?.fields?.subsensors?.item?.fields){
      const {subsensors}=s.fields;
      s={...s,fields:{...s.fields,subsensors:{...subsensors,item:{...subsensors.item!,fields:{...subsensors.item!.fields,range:union(number(8,0),list(number(8,0),2,2))}}}}};
    }
    if(attributeNames.includes(id))s=object({value:number(1),min:number(0),max:number(1)});
    if(['is_collidable','underwater_mount_breathing'].includes(id))s=object({});
    if(id==='heartbeat'&&s?.fields)s={...s,fields:{...s.fields,interval:union(number(1),string)}};
    if(id==='giveable'&&s?.fields)s={...s,fields:{...s.fields,items:list(item)}};
  }
  if(!s)return;
  let spec=enrich(s,id);
  if(kind==='entity')spec=retailShapes(id,spec);
  if(kind==='block'&&id==='destructible_by_mining'&&spec.choices){
    const field=miningField(ctx.format),ticks=miningTicks(ctx.format);
    spec.choices.push(observedField(object({[field]:number(ticks?20:1,ticks?-1:0)},[field])));
  }
  if(kind==='block'&&['collision_box','selection_box'].includes(id)&&spec.choices)
    spec.choices.push(observedField(object({origin:list(number(0),3,3),size:list(number(1,0),3,3)},['origin','size'])));
  if(kind==='block'&&['embedded_visual','item_visual','material_instances'].includes(id)){
    const material=object({texture:{type:'string',initial:'stone',hint:'terrain'},
      render_method:choice(...renderMethods(ctx)),face_dimming:bool(true),
      ambient_occlusion:modernMaterial(ctx)?number(1,0,10):union(bool(true),number(1,0,10)),isotropic:bool(false),
      ...modernMaterial(ctx)?{tint_method:choice(...tintMethods),alpha_masked_tint:bool(false)}:
        {tint_method:choice('none','grass','foliage','water')}});
    const instances=object({'*':material});
    instances.map=union(material,string);
    if(id==='material_instances')return instances;
    spec.fields!.material_instances=instances;
    const geometry=spec.fields!.geometry;
    for(const branch of geometry.choices??[]){
      const f=branch.fields?.identifier??branch;
      if(f.type==='string'){f.hint='geometry';f.initial='minecraft:geometry.full_block'}
      if(branch.fields?.bone_visibility)branch.fields.bone_visibility=map('string',union(bool(true),string,number(1),
        observedField(object({expression:string,version:int(12,-32768,32767)},['expression','version']))));
    }
  }
  if(kind==='biome'&&id==='overworld_generation_rules'&&spec.fields){
    for(const [name,f] of Object.entries(spec.fields)){
      const pairs=name==='generate_for_climates'?f.item:f.choices?.find(v=>v.type==='array')?.item?.choices?.find(v=>v.type==='array');
      if(!pairs?.item?.choices)continue;
      const [value]=pairs.item.choices;
      pairs.tuple=[name==='generate_for_climates'?value:{type:'string',initial:'minecraft:plains',hint:'biome'},int(1)];
    }
  }
  if(kind==='block'&&id==='instrument_sound'&&spec.map)return object({up:spec.map,down:spec.map});
  if(kind==='block'&&id==='block_entity'&&spec.fields){
    // The component and its extensions have separate release gates.
    if(!ctx.experiments?.upcomingCreatorFeatures)return object({dynamic_properties:spec.fields.dynamic_properties});
    const title=spec.fields.container?.fields?.title;
    if(title){title.pattern='^.{1,256}$';title.initial='Container'}
    return spec;
  }
  if(kind==='biome'&&spec.fields?.builder?.choices){
    // Retail exposes all discriminator names on each branch. Bind a branch to its matching name.
    const options=spec.fields.builder.choices;
    const types=options[0].fields?.type?.values;
    if(types?.length===options.length)options.forEach((option,i)=>{
      if(option.fields?.type)option.fields.type=choice(types[i]);
    });
  }
  if(kind==='spawn'){
    if(id==='is_experimental')return object({});
    if(id==='biome_filter')return filter;
    if(id==='brightness_filter')Object.assign(spec.fields!,{min:int(0,0,15),max:int(15,0,15)});
    if(id==='density_limit')Object.assign(spec.fields!,{surface:int(4),underground:int(4)});
    if(id==='delay_filter')Object.assign(spec.fields!,{spawn_chance:int(100,0,100)});
    if(id==='mob_event_filter'&&spec.fields){
      spec.fields.event=choice('minecraft:pillager_patrols_event','minecraft:wandering_trader_event','minecraft:ender_dragon_event');
      spec.required=['event'];
    }
    if(id==='weight'&&spec.fields)spec.fields.default=int(5,1);
  }
  if(kind==='particle'&&id.startsWith('particle_expire_if_'))return list(block,1);
  cache.set(tag,spec);
  return spec;
}
export const matchesType=(s:Property,v:unknown):boolean=>{
  if(s.type==='union')return !!s.choices?.some(f=>matchesType(f,v));
  if(s.type==='array')return Array.isArray(v);
  if(s.type==='filter')return !!v&&typeof v==='object';
  if(s.type==='object')return !!v&&typeof v==='object'&&!Array.isArray(v);
  if(s.type==='number'||s.type==='integer')return typeof v==='number'&&Number.isFinite(v)&&(s.type!=='integer'||Number.isInteger(v));
  return s.type==='boolean'?typeof v==='boolean':s.type!=='opaque'&&typeof v==='string';
};
export function valid(s:Property,v:unknown):boolean{
  if(s.type==='union')return !!s.choices?.some(f=>valid(f,v));
  if(!matchesType(s,v))return false;
  if(typeof v==='number')return v===s.sentinel||v>=(s.min??-Infinity)&&v<=(s.max??Infinity)&&v>(s.gt??-Infinity)&&v<(s.lt??Infinity);
  if(typeof v==='string')return (!s.values||s.values.includes(v))&&(!s.pattern||new RegExp(s.pattern).test(v))&&
    (s.type==='string'||!!v.trim());
  if(Array.isArray(v))return v.length>=(s.minItems??0)&&v.length<=(s.maxItems??Infinity)&&(s.tuple?s.tuple.length===v.length&&s.tuple.every((f,i)=>valid(f,v[i])):!s.item||v.every(x=>valid(s.item!,x)));
  if(v&&typeof v==='object'&&s.fields?.alpha_masked_tint&&!maskedTintAllowed(v as Record<string,unknown>))return false;
  if(v&&typeof v==='object'&&s.type==='object')return (s.required??[]).every(k=>Object.hasOwn(v,k))&&
    Object.entries(v).every(([k,x])=>{const f=s.fields?.[k]??s.map;return !f||f.type==='opaque'||valid(f,x)});
  return true;
}
export function defaultFor(s:Property,owner='',events:string[]=[]):unknown{
  if(s.existing)return;
  if(s.initial!==undefined&&valid(s,s.initial))return s.initial;
  if(s.type==='union')return s.choices?.map(f=>defaultFor(f,owner,events)).find(x=>x!==undefined);
  if(s.type==='object'){
    const value:Record<string,unknown>={};
    for(const k of s.required??[]){const f=s.fields?.[k];if(!f)return;const x=defaultFor(f,owner,events);if(x===undefined)return;value[k]=x}
    return value;
  }
  if(s.type==='array'&&s.item){
    if(s.tuple)return s.tuple.map(f=>defaultFor(f,owner,events));
    const v=defaultFor(s.item,owner,events);
    if(v===undefined&&s.minItems)return;
    return Array.from({length:s.minItems??0},()=>structuredClone(v));
  }
  if(s.type==='number'||s.type==='integer'){
    const start=s.min??(s.gt===undefined?0:s.gt+1);
    return [start,0,1,s.max,s.lt===undefined?undefined:s.lt-1].find(n=>valid(s,n));
  }
  if(s.type==='boolean')return false;
  if(s.type==='string')return s.values?.[0]??(valid(s,'')?'':s.pattern?.startsWith('^#')&&valid(s,'#ffffff')?'#ffffff':undefined);
  if(s.type==='item')return 'minecraft:wheat';
  if(s.type==='block')return 'minecraft:grass_block';
  if(s.type==='entity')return owner||undefined;
  if(s.type==='event')return events[0];
  if(s.type==='component')return 'minecraft:health';
  if(s.type==='filter')return {test:'is_family',subject:'other',value:'player'};
}
export function jsonDefinition(s:Property):JSONSchema{
  if(s.type==='opaque'||s.type==='filter')return {};
  if(s.sentinel!==undefined)return {anyOf:[jsonDefinition({...s,sentinel:undefined}),{type:'number',enum:[s.sentinel]}]};
  if(s.type==='union')return {anyOf:s.choices?.map(jsonDefinition)};
  if(s.type==='array')return {type:'array',items:s.tuple?.map(jsonDefinition)??(s.item&&jsonDefinition(s.item)),minItems:s.minItems,maxItems:s.maxItems};
  if(s.type==='object')return {type:'object',properties:Object.fromEntries(Object.entries(s.fields??{}).map(([k,v])=>[k,jsonDefinition(v)])),
    required:s.required,additionalProperties:s.map?jsonDefinition(s.map):true};
  return {type:['boolean','integer','number'].includes(s.type)?s.type:'string',minimum:s.min,maximum:s.max,exclusiveMinimum:s.gt,exclusiveMaximum:s.lt,
    enum:s.values,pattern:s.pattern,...s.initial!==undefined&&valid(s,s.initial)?{default:s.initial}:{}};
}
