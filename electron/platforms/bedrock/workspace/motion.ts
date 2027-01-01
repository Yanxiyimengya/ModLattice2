import {compileClip,nativeRate} from '../animation/model';
import {expressionCode} from '../animation/molang';
import {isObject} from '../schema';
import type {JsonObject} from '../../../kernel';

export type Playback={controller?:JsonObject;aliases?:Record<string,string>;layers?:unknown[]};
export const motionQueries=['life_time','anim_time','state_time','delta_time','key_frame_lerp_time','all_animations_finished',
  'any_animation_finished','modified_move_speed','ground_speed','is_moving','modified_distance_moved','distance_moved',
  'is_delayed_attacking','attack_time','is_attacking','has_target','is_on_ground','is_in_water','is_sprinting',
  'is_sneaking','is_alive','health','max_health','head_x_rotation','head_y_rotation','is_baby','is_on_fire'];

export function motionProgram(ids:Map<string,{id:number}>,animation:JsonObject,fail:(field:string)=>never,play:Playback={}){
  const obj=(v:unknown,field:string)=>isObject(v)?v:fail(field);
  const defs=obj(animation.animations,'animations');
  const names=Object.keys(defs);
  if(!names.length||names.length>64)return fail('animations (1..64)');
  const machine=play.controller??{initial_state:'default',states:{default:{animations:play.layers??names.slice(0,1)}}};
  const states=obj(machine.states,'states'),keys=Object.keys(states);
  const initial=String(machine.initial_state??'default');
  if(!keys.length||keys.length>128||!keys.includes(initial))return fail('initial_state '+initial);
  const variables=new Set(['variable.attack_time']);
  for(const state of Object.values(states)){
    const vars=obj(obj(state,'state').variables??{},'variables');
    for(const name of Object.keys(vars))variables.add('variable.'+name.toLowerCase());
  }
  let budget=262144;
  function code(v:unknown){
    if(typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e7)return [v];
    if(typeof v!=='string')return fail('Molang value');
    let tokens;
    try{tokens=expressionCode(v);}catch{return fail('Molang '+v.slice(0,80));}
    if((budget-=tokens.length)<0)return fail('Molang budget');
    for(const t of tokens)if(typeof t==='string'&&t.includes('.')&&
      !(t.startsWith('query.')&&motionQueries.includes(t.slice(6)))&&!variables.has(t))return fail('Molang '+t);
    return tokens;
  }
  function entries(value:unknown,field:string){
    if(!Array.isArray(value)||value.length>128)return fail(field);
    return value.map(e=>{
      if(typeof e==='string')return {name:e,expr:[1]};
      const pairs=Object.entries(obj(e,field));
      if(pairs.length!==1)return fail(field);
      return {name:pairs[0][0],expr:code(pairs[0][1])};
    });
  }
  function curve(v:unknown){
    const points=Object.entries(obj(v,'curve')).map(([x,y])=>[Number(x),Number(y)]).sort((a,b)=>a[0]-b[0]);
    if(!points.length||points.length>256||points.some((p,i)=>!p.every(Number.isFinite)||i>0&&points[i-1][0]===p[0]))return fail('curve');
    return points;
  }
  const graph=keys.map(name=>{
    const state=obj(states[name],'state '+name);
    for(const key of Object.keys(state))if(!['animations','transitions','blend_transition','blend_via_shortest_path','variables'].includes(key))return fail(name+'.'+key);
    const transitions=entries(state.transitions??[],'transitions').map(({name,expr})=>{
      if(!keys.includes(name))return fail('transition '+name);
      return {to:keys.indexOf(name),expr};
    });
    const layers=[...entries(state.animations??[],'animations'),...entries(play.controller?play.layers??[]:[],'layers')].map(({name,expr})=>{
      const clip=names.indexOf(play.aliases&&Object.hasOwn(play.aliases,name)?play.aliases[name]:name);
      if(clip<0)return fail('animation alias '+name);
      return {clip,expr};
    });
    const fade=state.blend_transition??0;
    const points=typeof fade==='number'?undefined:curve(fade);
    const duration=points?points[points.length-1][0]:Number(fade);
    if(!Number.isFinite(duration)||duration<0||duration>60)return fail('blend_transition');
    const vars=Object.entries(obj(state.variables??{},'variables')).map(([key,v])=>({
      key:'variable.'+key.toLowerCase(),expr:code(isObject(v)?v.input:v),
      points:isObject(v)&&v.remap_curve!==undefined?curve(v.remap_curve):undefined
    }));
    return {name,transitions,layers,vars,duration,points,shortest:state.blend_via_shortest_path===true};
  });
  let keyCount=0;
  const clips=names.map(name=>{
    const raw=obj(defs[name],name);
    for(const key of Object.keys(raw))if(!['animation_length','loop','bones','anim_time_update','blend_weight'].includes(key))return fail(name+'.'+key);
    const bones=obj(raw.bones??{},'bones');
    for(const [bone,v] of Object.entries(bones)){
      if(!ids.has(bone))return fail('animation.bone '+bone);
      for(const ch of Object.keys(obj(v,bone)))if(!['position','rotation','scale'].includes(ch))return fail(bone+'.'+ch);
    }
    const clip=compileClip(raw),rate=nativeRate(raw);
    const warnings=clip.warnings.filter(w=>w!=='blend_weight');
    const length=clip.duration||1;
    if(warnings.length||rate===undefined||length>60||clip.end>length)return fail(name+' '+(warnings[0]??'animation_length'));
    return {name,length,loop:clip.loop===true,hold:clip.loop==='hold_on_last_frame',rate,weight:code(raw.blend_weight??1),
      tracks:clip.tracks.map(track=>{
        if(!track.keys.length||track.keys.length>512||(keyCount+=track.keys.length)>32768)return fail('keyframe count');
        return {offset:(ids.get(track.bone)!.id-1)*9+({position:0,rotation:3,scale:6})[track.channel],
          keys:track.keys.map(k=>({time:k.time,pre:k.pre?.map(code),post:k.post!.map(code),
            split:!!k.pre?.some((v,i)=>v!==k.post?.[i]),smooth:k.interpolation==='catmullrom'}))};
      })};
  });
  return {initial:keys.indexOf(initial),states:graph,clips};
}
