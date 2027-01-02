import {parse,type ParseError} from 'jsonc-parser';
import {canonical,digest,object,record,type Dict} from '../../../../agent/node/data';
import {optional} from '../../../../changes';
import {requireArt as expect,type Part} from '../../../../artwork/workspace';
import {projectFile} from '../../../../files';
import {compileClip} from '../../animation/model';
import {sampleClip} from '../../animation/sample';
import {reset,step} from '../../controllers/preview';
import {aliases as referenced,type Controller} from '../../controllers/model';
import {library} from './library';
import type {ArtContext} from './artworkPlan';

type Index=Awaited<ReturnType<ArtContext['service']['agentIndex']>>;
export function dataFile(bytes:Buffer){
  const errors:ParseError[]=[];
  const value=parse(bytes.toString('utf8').replace(/^\uFEFF/,''),errors,{allowTrailingComma:true});
  expect(!errors.length&&object(value),'invalid_document');
  return value;
}
export async function projectAnimation(ctx:ArtContext,index:Index,args:Dict){
  const lib=library(index),rp=index.roots.rp;
  expect(lib&&rp!==undefined&&index.platforms,'project_required');
  const parts:Part[]=[];
  const targetPath=lib.resolve(String(args.target));
  const targets=index.platforms.filter(r=>r.kind==='entity'&&(r.key===args.target||r.path===targetPath));
  expect(targets.length===1,'unknown_or_ambiguous_target');
  const target=targets[0];
  for(const slot of ['model','texture','animation'] as const){
    if(slot==='animation'&&args.animation===undefined&&args.controller===undefined&&args.aliases===undefined)continue;
    const ref=args[slot]??target.links?.[slot];
    expect(typeof ref==='string',slot+'_required');
    const path=lib.physical(lib.resolve(ref));
    const row=index.platforms.find(r=>r.path===path&&r.kind===slot);
    expect(row&&path.startsWith(rp)&&row.path.endsWith(slot==='texture'?'.png':'.json'),'unknown_'+slot);
    expect(row.scope==='common'||row.scope===target.scope,'scope_mismatch');
    const data=await optional(await projectFile(ctx.session.project.path,path));
    expect(data&&data.length<=(slot==='texture'?16:4)*1024*1024,'invalid_'+slot);
    parts.push({slot,name:path,data,hash:digest(data)});
  }
  const fingerprint=digest(canonical(parts.map(p=>[p.name,p.hash])));
  return {parts,fingerprint,asset:'@project',revision:0,folder:'',format:'project',ignored:[]};
}

export function animationBinding(clips:string[],args:Dict,controller?:Dict){
  const aliases:Record<string,string>=Object.create(null);
  const requested=typeof args.aliases==='string'?record(args.aliases,16384):{};
  for(const [alias,id] of Object.entries(requested)){
    expect(/^[A-Za-z_][\w.-]{0,127}$/.test(alias)&&!['constructor','prototype','__proto__','modlattice_art'].includes(alias)&&
      typeof id==='string'&&clips.includes(id),'invalid_animation_alias');
    aliases[alias]=id;
  }
  const layers:string[]=[];
  if(controller){
    const states=controller.states;
    expect(object(states)&&Object.hasOwn(states,String(controller.initial_state??'default')),'invalid_initial_state');
    for(const name of referenced(controller)){
      if(aliases[name])continue;
      const matches=clips.filter(id=>id===name||id.endsWith('.'+name));
      expect(/^[A-Za-z_][\w.-]{0,127}$/.test(name)&&!['constructor','prototype','__proto__','modlattice_art'].includes(name)&&matches.length===1,'unknown_animation_alias '+name);
      aliases[name]=matches[0];
    }
    for(const state of Object.values(states)){
      expect(object(state),'invalid_state');
      if(Array.isArray(state.transitions))for(const edge of state.transitions)
        expect(object(edge)&&Object.keys(edge).length===1&&Object.hasOwn(states,Object.keys(edge)[0]),'invalid_transition');
    }
    aliases.modlattice_art=String(args.controller);
    layers.push('modlattice_art');
  }else if(Object.keys(aliases).length)layers.push(...Object.keys(aliases));
  else if(clips.length){
    aliases.modlattice_art=clips[0];
    layers.push('modlattice_art');
  }
  return {aliases,layers};
}

export function sampleAnimation(data:Buffer,args:Dict,aliases:Record<string,string>,controller?:Dict,limit=32):Dict{
  const animations=dataFile(data).animations;
  expect(object(animations),'invalid_animation');
  const name=String(args.clip??(!controller&&Object.values(aliases)[0]||Object.keys(animations)[0]));
  expect(Object.hasOwn(animations,name)&&object(animations[name]),'unknown_clip');
  const clip=compileClip(animations[name]);
  const input=typeof args.queries==='string'?record(args.queries,4096):{};
  const queries:Record<string,number>=Object.create(null);
  for(const [key,value] of Object.entries(input)){
    expect(typeof value==='number'&&Number.isFinite(value),'invalid_query');
    queries[key.replace(/^q\./,'query.')]=value;
  }
  const time=Number(args.timeMs??0)/1000;
  let transition;
  if(!controller&&args.clip===undefined&&Object.keys(aliases).length>1){
    expect(args.state===undefined,'controller_required');
    // Reuse the editor's mixer for additive position/rotation, scale, speed and loops.
    const layers=Object.keys(aliases);
    const machine:Controller={states:{default:{animations:layers}}};
    const clips=new Map<string,ReturnType<typeof compileClip>>();
    for(const alias of layers){
      const key=aliases[alias];
      expect(Object.hasOwn(animations,key)&&object(animations[key]),'unknown_clip');
      clips.set(alias,compileClip(animations[key]));
    }
    const frame=step(machine,reset(machine),time,queries,clips);
    const bones=Object.entries(frame.pose);
    return {clip:null,layers,time,transition:null,bones:bones.length,pose:Object.fromEntries(bones.slice(0,limit)),
      truncated:bones.length>limit,warnings:frame.warnings.slice(0,12)};
  }
  if(controller){
    const machine=controller as unknown as Controller;
    const frame=reset(machine,typeof args.state==='string'?args.state:undefined);
    expect(Object.hasOwn(machine.states,frame.name),'unknown_state');
    const clips=new Map<string,ReturnType<typeof compileClip>>();
    for(const [alias,id] of Object.entries(aliases)){
      const raw=animations[id];
      if(object(raw))clips.set(alias,compileClip(raw));
    }
    const next=step(machine,frame,time,queries,clips);
    transition={from:frame.name,to:next.name,edge:next.edge?.index??null,blending:!!next.from,
      pose:Object.fromEntries(Object.entries(next.pose).slice(0,limit)),warnings:next.warnings.slice(0,12)};
  }else expect(args.state===undefined,'controller_required');
  const sample=sampleClip(clip,clip.loop===true&&clip.duration?time%clip.duration:Math.min(time,clip.duration||time),queries);
  const bones=Object.entries(sample.pose);
  return {clip:name,time,transition:transition??null,bones:bones.length,pose:Object.fromEntries(bones.slice(0,limit)),truncated:bones.length>limit,warnings:sample.warnings.slice(0,12)};
}
