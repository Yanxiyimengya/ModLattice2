import type {JsonObject} from '../../../kernel';
import {isObject} from '../schema';
import type {Row} from './schema';
import type {Playback} from './motion';

// Resolve RP names in the scope of a single client entity. The UUID edge
// selects the source collection. Controller aliases are local to that entity.
export function playback(files:Iterable<Row>,read:(row:Row)=>JsonObject,member:string,entity:string,
  animation:JsonObject,config:unknown,fail:(field:string)=>never):Playback{
  const rp=[...files].filter(r=>r.file.member===member&&r.file.codec==='json'&&!r.file.subpack);
  let aliases:Record<string,string>=Object.create(null),layers:unknown[]=[];
  if(typeof config==='string'&&config){
    const stored=JSON.parse(config);
    aliases=stored.aliases;layers=stored.layers;
  }else{
    for(const row of rp){
      if(!row.file.path.startsWith('entity/'))continue;
      const body=read(row)['minecraft:client_entity'];
      if(!isObject(body)||!isObject(body.description)||body.description.identifier!==entity)continue;
      const desc=body.description;
      if(isObject(desc.animations))for(const [alias,id] of Object.entries(desc.animations)){
        if(typeof id==='string')aliases[alias]=id;
      }
      if(isObject(desc.scripts)&&Array.isArray(desc.scripts.animate))layers=desc.scripts.animate;
      break;
    }
  }
  const defs=animation.animations;
  if(!isObject(defs))return fail('animations');
  const controllers:string[]=[];
  const active=layers.filter(layer=>{
    const key=typeof layer==='string'?layer:isObject(layer)?Object.keys(layer)[0]:'';
    const id=aliases[key];
    if(id?.startsWith('controller.animation.')){
      if(typeof layer!=='string')return fail('conditional controller '+key);
      controllers.push(id);return false;
    }
    return !!id&&Object.hasOwn(defs,id);
  });
  if(!controllers.length)return {aliases,layers:active.length?active:undefined};
  if(controllers.length>1)return fail('multiple simultaneous animation controllers');
  for(const row of rp){
    if(!row.file.path.startsWith('animation_controllers/'))continue;
    const group=read(row).animation_controllers;
    if(!isObject(group)||!Object.hasOwn(group,controllers[0]))continue;
    const controller=group[controllers[0]];
    if(!isObject(controller))return fail(controllers[0]);
    return {aliases,controller,layers:active};
  }
  return fail('missing controller '+controllers[0]);
}
