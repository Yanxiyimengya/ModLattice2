import {read, record, array, finite} from '../../../serialization/values';
import {editShape,focused} from '../discovery/entityForms';
import {needsLocalEvent} from '../discovery/templates';
import {properties as nativeProperties,valid} from '../discovery/properties';
import {scalarValid} from '../discovery/native';
import {locomotion,movementInteger} from './movement';
import {entityKeys} from '../compatibility/entityKeys';
import {object,type Entry} from '../bedrock';
import {biomeTypes} from '../compatibility/biomeFilters';
import {capability} from '../compatibility/bedrock';
import {versionNumber,type Context} from '../compatibility/target';
import type {Finding} from '../compatibility/inspect';
import {syntax} from '../controllers/diagnostics';
import {entries,list} from '../controllers/model';
import {msg,type Message} from '../../../i18n';
import {root,client,spawn,damage,combinations,kinds,retaliate,swimWith,targeting,type Path,type Data} from './schema';

function nativeExtras(key:string,field:string){
  if(key.startsWith('behavior.')&&field==='control_flags')return true;
  if(key.startsWith('navigation.'))return ['using_door_annotation','blocks_to_avoid','can_float'].includes(field);
  const extras:Record<string,string[]>={
    breathable:['breathe_blocks','non_breathe_blocks','can_dehydrate','totalSupply','suffocateTime','inhaleTime'],
    // The retail parrot supplies these in its wild group despite omissions in the JSON schema.
    'behavior.random_fly':['avoid_damage_blocks','y_offset'],
    'movement.jump':['jump_delay'],'behavior.random_hover':['hover_height'],
    'behavior.float_wander':['float_duration'], 'behavior.swim_with_entity':['entity_types'],
    underwater_movement:['max','min'],'movement.dolphin':['max_turn'],
  };
  return extras[key]?.includes(field);
}
const rows=(v:unknown)=>Array.isArray(v)?v:object(v)?[v]:[];
const named=(v:unknown):v is string=>typeof v==='string'&&!!v.trim();
export function inspectEntity(doc:Data,ctx:Context){
  const findings:Finding[]=[];
  const refs={events:new Set<string>(),groups:new Set<string>(),properties:new Set<string>()};
  function add(path:Path,message:Message,warning=false){
    findings.push({path,code:'entity',message,level:warning?'warning':'error'});
  }
  const bad=(p:Path)=>add(p,msg('mob.bad',{name:String(p.at(-1))}));
  const gate=(p:Path,id:string)=>{
    const d=capability(ctx,id);
    if(!d.allowed && d.reason)add(p,d.reason,d.status==='unknown');
  };
  const key=doc?.[root]?root:doc?.[client]?client:spawn;
  const body=record(doc?.[key]),d=record(body.description);
  const path=[key],desc=[key,'description'];
  if(!object(body)||!named(d?.identifier)){bad([...desc,'identifier']);return {findings,refs};}
  const props=d.properties,groups=body.component_groups,events=body.events;
  function ref(type:keyof typeof refs,value:unknown,p:Path){
    if(typeof value!=='string'||!value.trim())return bad(p);
    refs[type].add(value);
    const records=type==='events'?events:type==='groups'?groups:props;
    if(!Object.hasOwn(records??{},value)&&!(type==='events'&&value.startsWith('minecraft:')))
      add(p,msg('mob.missing',{name:value}),type==='events');
  }
  function filter(value:unknown,p:Path,depth=0){
    if(value===undefined)return;
    if(depth>100)return;
    if(Array.isArray(value)){value.forEach((v,i)=>filter(v,[...p,i],depth+1));return;}
    if(!object(value))return bad(p);
    for(const k of combinations)if(k in value){
      if(!Array.isArray(value[k])||!value[k].length)bad([...p,k]);
      else filter(value[k],[...p,k],depth+1);
    }
    if('test'in value&&!named(value.test))bad([...p,'test']);
    if(typeof value.test==='string'&&['is_family','is_biome','has_biome_tag'].includes(value.test)&&!named(value.value))bad([...p,'value']);
    if(value.test==='is_biome' && named(value.value) && !biomeTypes(ctx).includes(value.value))
      add([...p,'value'],msg('native.biomeTypeUnknown',{id:value.value}),true);
    if(value.test==='has_property'&&(!value.subject||value.subject==='self')&&named(value.value))refs.properties.add(value.value);
    if(typeof value.test==='string' && /^(int|bool|float|enum)_property$/.test(value.test) && (!value.subject||value.subject==='self')){
      ref('properties',value.domain,[...p,'domain']);
      const prop=typeof value.domain==='string'&&read(props,value.domain);
      if(object(prop) && prop.type+'_property'!==value.test)bad([...p,'test']);
    }
  }
  if(key===spawn){
    if(body.conditions!==undefined && !Array.isArray(body.conditions))bad([...path,'conditions']);
    for(const [i,row] of list(body.conditions).entries()){
      const at=[...path,'conditions',i];
      if(!object(row)){bad(at);continue;}
      for(const id of ['brightness_filter','density_limit','weight','herd']){
        const value=row['minecraft:'+id],spec=nativeProperties(ctx,'spawn',id);
        if(object(value)&&spec?.fields)for(const k of Object.keys(value)){
          const field=spec.fields[k];
          if(field&&['default','min','max','min_size','max_size','surface','underground','adjust_for_weather'].includes(k)&&!valid(field,value[k]))
            bad([...at,'minecraft:'+id,k]);
        }
      }
      filter(row['minecraft:biome_filter'],[...at,'minecraft:biome_filter']);
      for(const [name,min,max] of [['minecraft:herd','min_size','max_size'],['minecraft:brightness_filter','min','max']])
        {
          const low=read(row,name,min), high=read(row,name,max);
          if(typeof low==='number'&&typeof high==='number'&&low>high)bad([...at,name]);
        }
    }
    return {findings,refs};
  }
  for(const key of ['is_spawnable','is_summonable'])if(d[key]!==undefined&&typeof d[key]!=='boolean')bad([...desc,key]);
  for(const field of key===client?['animations','sound_effects','particle_effects']:['animations']){
    const map=d[field];
    if(map===undefined)continue;
    if(!object(map)){bad([...desc,field]);continue;}
    for(const [alias,id] of Object.entries(map))if(!named(id))bad([...desc,field,alias]);
  }
  const animate=read(d,'scripts','animate');
  if(animate!==undefined&&!Array.isArray(animate))bad([...desc,'scripts','animate']);
  for(const r of entries(animate)){
    const at=[...desc,'scripts','animate',r.index];
    if(!Object.hasOwn(d.animations??{},r.name))add(at,msg('ac.missing',{alias:r.name}),true);
    if(typeof r.expression==='string'&&!syntax(r.expression))add(at,msg('ac.molang'));
  }
  if(key===client)return {findings,refs};
  for(const k of ['components','component_groups','events'])if(k in body&&!object(body[k])) {
    if (k==='events' && body[k]===null && versionNumber(ctx.version)>=versionNumber('1.26.10') &&
        versionNumber(typeof doc.format_version==='string'?doc.format_version:'')>=versionNumber('1.26.0')) add([root,k],msg('native.nullEvents'),true);
    else bad([root,k]);
  }
  if(props!==undefined&&(!object(props)||Object.keys(props).length>32))bad([...desc,'properties']);
  for(const [name,v] of Object.entries(props??{})){
    const p=[...desc,'properties',name];
    if(!object(v)||!name.includes(':')){bad(p);continue;}
    if(typeof v.type!=='string'||!kinds.some(t=>t===v.type))continue; // Future property kinds remain source-owned.
    if(typeof v.default==='string'&&!syntax(v.default))add([...p,'default'],msg('ac.molang'));
    if(v.client_sync!==undefined&&typeof v.client_sync!=='boolean')bad([...p,'client_sync']);
    if(v.type==='enum'){
      if(!Array.isArray(v.values)||!v.values.length||v.values.length>16||new Set(v.values).size!==v.values.length||
        v.values.some((s:unknown)=>typeof s!=='string'||!/^[A-Za-z]\w{0,31}$/.test(s)))bad([...p,'values']);
      else if(typeof v.default!=='string'||(!v.values.includes(v.default)&&/^[\w]+$/.test(v.default)))bad([...p,'default']);
    }else if(v.type==='bool'){
      if(!['string','boolean'].includes(typeof v.default))bad([...p,'default']);
    }else {
      const valid=v.type==='int'?Number.isInteger:Number.isFinite;
      if(!Array.isArray(v.range)||v.range.length!==2||!v.range.every(valid)||v.range[0]>v.range[1])bad([...p,'range']);
      else if(typeof v.default!=='string'&&(typeof v.default!=='number'||!valid(v.default)||v.default<v.range[0]||v.default>v.range[1]))bad([...p,'default']);
    }
  }
  function eventRef(node:unknown,p:Path){
    if(typeof node==='string')ref('events',node,p);
    else if(object(node)&&node.event!==undefined&&(!node.target||node.target==='self'))ref('events',node.event,[...p,'event']);
  }
  function event(node:unknown,at:Path,depth:number){
    if(!object(node)){bad(at);return;}
    if(depth>100)return;
    if(node.filters!==undefined&&!depth)gate([...at,'filters'],'entity.event.root_filter');
    filter(node.filters,[...at,'filters']);
    for(const op of ['add','remove']){
      const names=read(node,op,'component_groups');
      if(op==='remove'&&names===undefined&&object(node[op]))for(const [id,value] of Object.entries(node[op])){
        if(Object.hasOwn(groups??{},id)&&object(value)&&!Array.isArray(value)&&!Object.keys(value).length)
          ref('groups',id,[...at,op,id]);
      }
      if(names!==undefined) {
        if(!Array.isArray(names))bad([...at,op,'component_groups']);
        else names.forEach((v,i)=>ref('groups',v,[...at,op,'component_groups',i]));
      }
    }
    if('set_property' in node&&!object(node.set_property))bad([...at,'set_property']);
    for(const [k,v] of Object.entries(node.set_property??{})){
      const target=[...at,'set_property',k];
      ref('properties',k,target);
      const property=record(read(props,k));
      if(typeof property.type!=='string'||!kinds.some(t=>t===property.type))continue;
      if(typeof v==='string'){
        if(property.type==='enum'&&array(property.values).includes(v))continue;
        if(!syntax(v)||property.type==='enum'&&/^\w+$/.test(v))bad(target);
      }else if(property.type==='enum'||(property.type==='bool'?typeof v!=='boolean':typeof v!=='number'))bad(target);
    }
    eventRef(node.trigger,[...at,'trigger']);
    for(const k of ['sequence','randomize'])if(k in node){
      if(!Array.isArray(node[k]))bad([...at,k]);
      else node[k].forEach((v:unknown,i:number)=>event(v,[...at,k,i],depth+1));
    }
  }
  for(const [name,value] of Object.entries(events??{}))event(value,[root,'events',name],0);
  const nativeKeys=entityKeys(ctx);
  // Groups may supply or replace capabilities at run time. Avoid inferring
  // simultaneous activation, or requiring one specific movement implementation.
  const available=new Set([body.components,...Object.values(groups??{})].flatMap(v=>Object.keys(v??{})));
  const navigation=[...available].some(k=>k.startsWith('minecraft:navigation.'));
  function movementFields(name:string,c:unknown,at:Path){
    const key=name.slice(10);
    if(!nativeKeys?.keys.has(name))return;
    if(key==='jump.dynamic'&&!available.has('minecraft:movement.skip'))
      add(at,msg('mob.requires',{key:name,other:'minecraft:movement.skip'}),true);
    if(!Object.hasOwn(locomotion,key))return;
    if(!object(c)){
      // Some dynamic attributes have scalar forms not described by a field schema.
      if(key.startsWith('behavior.')||key.startsWith('movement.')||key.startsWith('navigation.'))bad(at);
      return;
    }
    if(key==='behavior.swim_up_for_breath'&&!available.has('minecraft:breathable'))
      add(at,msg('mob.requires',{key:name,other:'minecraft:breathable'}),true);
    if(!navigation&&['behavior.random_swim','behavior.random_stroll','behavior.random_fly','behavior.random_hover','behavior.swim_wander','behavior.swim_with_entity'].includes(key))
      add(at,msg('mob.noNavigation',{key:name}),true);
    const values=locomotion[key];
    for(const [field,value] of Object.entries(c)){
      const path=[...at,field];
      if(field==='priority'&&key.startsWith('behavior.'))continue;
      if(key==='behavior.swim_up_for_breath'&&field==='material_type'){
        if(typeof value!=='string')bad(path);
        else if(!['water','lava','any'].includes(value))add(path,msg('mob.checkField',{key:name,field}),true);
      }else if(Object.hasOwn(values,field)){
        if(typeof value!==typeof values[field]||movementInteger(key,field)&&!Number.isInteger(value))bad(path);
      }else if(!nativeExtras(key,field)){
        // Generated schemas leave additionalProperties open. Do not reject
        // author extensions or unmodeled fields as registration errors.
        add(path,msg('mob.checkField',{key:name,field}),true);
      }
    }
  }
  function components(data:unknown,p:Path){
    if(!object(data))return bad(p);
    for(const prefix of ['minecraft:movement.','minecraft:navigation.']){
      const keys=Object.keys(data).filter(k=>k.startsWith(prefix)&&nativeKeys?.keys.has(k));
      for(const key of keys.slice(1))add([...p,key],msg('mob.controlConflict',{key,other:keys[0]}),true);
    }
    const hp=record(data['minecraft:health']);
    if(typeof hp?.value==='number'&&typeof hp.max==='number'&&hp.value>hp.max)add([...p,'minecraft:health'],msg('components.healthLimit'));
    for(const [name,c] of Object.entries(data)){
      movementFields(name,c,[...p,name]);
      if(!object(c))continue;
      const at=[...p,name];
      if(name.startsWith('minecraft:behavior.')&&'priority' in c){
        const known=nativeKeys?.keys.has(name)&&Object.hasOwn(locomotion,name.slice(10));
        if(known ? typeof c.priority!=='number'||!Number.isInteger(c.priority)||c.priority<0 : typeof c.priority==='number'&&!Number.isInteger(c.priority))
          bad([...at,'priority']);
      }
      if(name==='minecraft:rideable'){
        const count=c.seat_count??1;
        if(typeof count!=='number'||!Number.isInteger(count)||count<1)bad([...at,'seat_count']);
        if('controlling_seat' in c&&(typeof count!=='number'||typeof c.controlling_seat!=='number'||!Number.isInteger(c.controlling_seat)||c.controlling_seat<0||c.controlling_seat>=count))bad([...at,'controlling_seat']);
        for(const k of ['on_rider_enter_event','on_rider_exit_event'])if(c[k])eventRef(c[k],[...at,k]);
      }
      if(name==='minecraft:addrider'){
        const ride=data['minecraft:rideable']??read(body.components,'minecraft:rideable');
        if(ride&&Array.isArray(c.riders)&&c.riders.length>(finite(read(ride,'seat_count'))??1))bad([...at,'riders']);
      }
      if(name==='minecraft:behavior.random_search_and_dig')for(const k of ['on_digging_start','on_fail_during_digging','on_fail_during_searching','on_item_found','on_searching_start','on_success']){
        if(c[k])eventRef(c[k],[...at,k]);
      }
      if(name==='minecraft:ageable'||name==='minecraft:breedable'||name==='minecraft:offspring'){
        const kind=name.slice(10);
        const spec=nativeProperties(ctx,'entity',name);
        for(const k of ['duration','breed_cooldown','extra_baby_chance','require_tame','require_full_health','allow_sitting','causes_pregnancy']){
          const f=spec?.fields?.[k];if(f&&k in c&&!valid(f,c[k]))bad([...at,k]);
        }
        const response=(v:unknown,p:Path)=>{eventRef(v,p);filter(read(v,'filters'),[...p,'filters'])};
        if(kind==='ageable'){
          for(const field of ['grow_up','pause_growth','reset_growth'])response(c[field],[...at,field]);
          for(const field of ['pause_growth','reset_growth','pause_growth_items','reset_growth_items'])
            if(field in c)gate([...at,field],'entity.ageable.'+field);
          filter(c.interact_filters,[...at,'interact_filters']);
        }
        if(kind==='breedable'){
          filter(c.love_filters,[...at,'love_filters']);
          const mates=c.breeds_with;
          if(Array.isArray(mates))mates.forEach((v,i)=>response(v?.breed_event,[...at,'breeds_with',i,'breed_event']));
          else if(object(mates))for(const [key,val] of Object.entries(mates)){
            if(key.includes(':')||key==='breed_event')response(val,[...at,'breeds_with',key]);
          }
        }
        if(kind==='offspring'){
          gate(at,'entity.offspring');
          if(object(c.offspring_pairs))for(const [mate,child] of Object.entries(c.offspring_pairs))
            if(!named(mate)||!named(child))bad([...at,'offspring_pairs',mate]);
        }
        for(const field of ['feed_items','breed_items','drop_items','pause_growth_items','reset_growth_items']){
          const value=c[field];if(!Array.isArray(value))continue;
          value.forEach((row,i)=>{
            if(!object(row))return;
            const p=[...at,field,i];
            if('result_item' in row)gate([...p,'result_item'],'entity.'+kind+'.result_item');
            for(const k of ['item','result_item','transform_to_item'])if(k in row&&!named(row[k]))bad([...p,k]);
            if('growth' in row&&(typeof row.growth!=='number'||!Number.isFinite(row.growth)||row.growth<0||row.growth>1))bad([...p,'growth']);
          });
        }
      }
      if(needsLocalEvent(name)){
        if(name.startsWith('minecraft:on_')&&name!=='minecraft:on_equipment_changed'){eventRef(c,at);filter(c.filters,[...at,'filters'])}
        for(const [i,row] of list(c.slots).entries())for(const key of ['on_equip','on_unequip']){
          if(object(row)&&key in row)eventRef(row[key],[...at,'slots',i,key]);
        }
        for(const [i,gene] of list(c.genes).entries())for(const [j,variant] of list(read(gene,'genetic_variants')).entries()){
          if(object(variant)&&variant.birth_event)eventRef(variant.birth_event,[...at,'genes',i,'genetic_variants',j,'birth_event']);
        }
        for(const field of ['on_inside_range','on_outside_range','on_vision_lost_inside_range','looked_at_event','not_looked_at_event',
          'on_open','on_close','on_target_open','on_start','on_done','on_lay','on_drop_attempt','tame_event'])
          if(field in c)eventRef(c[field],[...at,field]);
        if(name==='minecraft:interact'){
          for(const [i,row] of list(c.interactions).entries()){
            const p=[...at,'interactions',i,'on_interact'];
            eventRef(read(row,'on_interact'),p);
            filter(read(row,'on_interact','filters'),[...p,'filters']);
          }
        }
        for(const field of ['subsensors','scheduled_events','on_break','block_list']){
          for(const [i,node] of list(c[field]).entries()){
            if(!object(node))continue;
            const loc=[...at,field,i];
            eventRef(node,loc);
            for(const k of ['entered_block_event','exited_block_event','on_block_broken'])if(k in node)eventRef(node[k],[...loc,k]);
            for(const k of ['event_filters','filters'])filter(node[k],[...loc,k]);
          }
        }
      }
      if(focused(name)){
        const shape=editShape(ctx,name)!;
        for(const [field,spec] of Object.entries(shape.fields)){
          if(Object.hasOwn(c,field)&&!scalarValid(spec,c[field]))bad([...at,field]);
        }
        for(const field of name==='minecraft:tameable'?['tame_event']:name==='minecraft:sittable'?['sit_event','stand_event']:[]){
          eventRef(c[field],[...at,field]);
        }
        if(name==='minecraft:tameable'&&Array.isArray(c.tame_items))c.tame_items.forEach((item:unknown,i:number)=>{
          if(!object(item))return;
          const p=[...at,'tame_items',i];
          if('result_item' in item){
            gate([...p,'result_item'],'entity.tameable.result_item');
            if(!named(item.result_item))bad([...p,'result_item']);
          }
          if('item' in item&&!named(item.item))bad([...p,'item']);
        });
        if(name==='minecraft:behavior.trade_with_player')filter(c.filters,[...at,'filters']);
        if(name==='minecraft:behavior.follow_owner'&&'post_teleport_distance' in c)
          gate([...at,'post_teleport_distance'],'entity.behavior.follow_owner.post_teleport_distance');
        if(name==='minecraft:behavior.follow_owner'&&(c.start_distance??10)<=(c.stop_distance??2))
          add([...at,'start_distance'],msg('components.discovery.followRange'),true);
        if(name==='minecraft:behavior.look_at_trading_player'&&c.look_time!==undefined){
          const bounds=Array.isArray(c.look_time)?c.look_time:[read(c.look_time,'min'),read(c.look_time,'max')];
          if(bounds.every(Number.isFinite)&&(bounds.length!==2||bounds[0]<0||bounds[0]>bounds[1]))bad([...at,'look_time']);
        }
        if(shape.complex.includes('control_flags')&&Array.isArray(c.control_flags)&&
          c.control_flags.some((v:unknown)=>!['move','look','jump'].includes(String(v))))add([...at,'control_flags'],msg('mob.checkField',{key:name,field:'control_flags'}),true);
      }
      if(name==='minecraft:collision_box')for(const dim of ['height','width']){
        if(typeof c[dim]==='number'&&c[dim]<0)bad([...at,dim]);
      }
      if(name==='minecraft:movement'&&typeof c.value==='number'&&c.value<0)bad([...at,'value']);
      if(name==='minecraft:type_family'&&(!Array.isArray(c.family)||!c.family.every(named)))bad([...at,'family']);
      if(name===targeting&&Array.isArray(c.attack_interval)){
        gate([...at,'attack_interval'],'entity.target.attack_interval_range');
        const [min,max]=c.attack_interval;
        if(c.attack_interval.length!==2||!Number.isInteger(min)||!Number.isInteger(max)||min<0||max<min)bad([...at,'attack_interval']);
      }
      if(name==='minecraft:behavior.delayed_attack'&&typeof c.hit_delay_pct==='number'&&(c.hit_delay_pct<0||c.hit_delay_pct>1))bad([...at,'hit_delay_pct']);
      if(name===targeting||name===retaliate||name===swimWith)rows(c.entity_types).forEach((r,i)=>{
        const row=Array.isArray(c.entity_types)?[...at,'entity_types',i]:[...at,'entity_types'];
        filter(r?.filters,[...row,'filters']);
        if(r?.max_dist!==undefined&&typeof r.max_dist==='number'&&r.max_dist<0)bad([...row,'max_dist']);
      });
      if(name===damage||name==='minecraft:environment_sensor')rows(c.triggers).forEach((r,i)=>{
        const row=Array.isArray(c.triggers)?[...at,'triggers',i]:[...at,'triggers'];
        if(!object(r))return bad(row);
        if(typeof r.deals_damage==='string'){
          gate([...row,'deals_damage'],'entity.damage_sensor.deals_damage_enum');
          if(!['yes','no','no_but_side_effects_apply'].includes(r.deals_damage))add([...row,'deals_damage'],msg('mob.bad',{name:'deals_damage'}),true);
        }else if('deals_damage' in r&&typeof r.deals_damage!=='boolean')bad([...row,'deals_damage']);
        filter(read(r,'on_damage','filters'),[...row,'on_damage','filters']);
        filter(r.filters,[...row,'filters']);
        eventRef(r.on_damage,[...row,'on_damage']);eventRef(r,row);
      });
      if(name==='minecraft:timer'){
        eventRef(c.time_down_event,[...at,'time_down_event']);
        filter(read(c,'time_down_event','filters'),[...at,'time_down_event','filters']);
      }
    }
  }
  if(body.components!==undefined)components(body.components,[root,'components']);
  for(const [name,value] of Object.entries(groups??{}))components(value,[root,'component_groups',name]);
  return {findings,refs};
}

// Missing vanilla or external definitions are warnings. Same-side duplicates cannot be picked unambiguously.
export function entityLinks(objects:Entry[]){
  const warnings:{path:string;message:Message}[]=[];
  const ids=new Set(objects.filter(o=>o.kind==='entity').map(o=>o.id));
  const count=new Map<string,number>();
  for(const o of objects)if(o.entityPart){
    const key=o.entityPart.kind+':'+o.entityPart.id;
    count.set(key,(count.get(key)??0)+1);
  }
  for(const row of objects){
    if(!row.entityPart||!ids.has(row.entityPart.id))continue;
    const {kind,id}=row.entityPart;
    if(count.get(kind+':'+id)!>1)warnings.push({path:row.path,message:msg('errors.duplicateId',{id})});
  }
  return warnings;
}
