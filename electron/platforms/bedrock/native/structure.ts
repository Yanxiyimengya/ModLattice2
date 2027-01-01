import {originalBlock} from './blockPayload';
import {int,string,tag,compound,encodeStack,itemList} from './stackTags';
import {describePosition,unpackPosition} from './positionData';
import type {CellRecord} from '../world/types';
import {leader,partner} from '../world/records';
import {checkStorage,readStorage,storageFields} from './containerData';
import type {BlockRecord} from './structureView';
import {isDeepStrictEqual} from 'node:util';
import {safeOverlay} from '../world/stateRules';
import {checkSceneChanges} from './structureRules';
import type {StateContext} from '../world/stateRules';
import {failure} from '../../../i18n';
import {newStructureSize,structureBlock,structureBytes,structureCellLimit,structurePosition,structureText,type StructureView} from './structureView';
import {canonicalLayout,layoutView,layoutBlock,jigsawBlock,resizePlan} from './structureLayout';

import {limit,readRoot,readCompound,valid,type Node,type Plan} from './nbt';

const schema=(items:boolean):Plan=>({
  format_version:true,size:true,structure_world_origin:true,
  structure:{block_indices:{'*':true},entities:true,palette:{default:{
    block_palette:{'*':{name:true,states:{'*':true},version:true}},
    block_position_data:{'*':{block_entity_data:{id:true,facing:true,target:true,target_pool:true,name:true,final_state:true,joint:true,LootTable:true,...(items?storageFields:{Items:true}),CustomName:true}}},
  }}},
});
function allowed(condition:unknown):asserts condition {
  if (!condition) throw failure('native.lockedNBT');
}

function decode(data:Buffer,transfer=false) {
  // Invalid item encodings or too many projected list children must not
  // prevent opening a structure previously supported in count-only mode.
  let document:Node,inspect=true;
  try{document=readRoot(data,schema(true),structureBytes);}
  catch{document=readRoot(data,schema(false),structureBytes);inspect=false;}
  const root=document.children!;
  const f=root.format_version;
  valid(f?.type===3 && f.value===1);
  function vector(row:Node) {
    valid(row?.type===9 && row.subtype===3 && row.count===3);
    return [0,1,2].map(i=>data.readInt32LE(row.start+5+4*i));
  }
  const size=vector(root.size),origin=vector(root.structure_world_origin);
  valid(size.every(x=>x>0));
  const volume=size[0]*size[1]*size[2];
  limit(volume<=structureBytes/8);
  const s=root.structure?.children,p=s?.palette?.children?.default?.children;
  valid(s && p && s.entities?.type===9 && (s.entities.subtype===10 || s.entities.count===0));
  const palette=p.block_palette, indices=s.block_indices;
  valid(palette?.type===9 && (palette.subtype===10 || palette.count===0) &&
    indices?.type===9 && indices.subtype===9 && indices.count===2);
  const strings=new Map<string,Node>();
  const view:StructureView={format_version:1,size,origin,entities:s.entities.count!,palette:[],protected:[],connectors:[],loot:[]};
  for (const [i,entry] of Object.entries(palette.children??{})) {
    const b=entry.children;
    valid(b && b.name?.type===8 && b.name.value && (b.version?.type===3 || b.version?.type===4) &&
      typeof b.version.value==='number' && b.states?.type===10);
    const states=Object.fromEntries(Object.entries(b.states.children??{}).filter(([,v])=>v.value!==undefined)
      .map(([k,v])=>[k,v.value!]));
    strings.set('block.'+i,b.name);
    const entries=Object.entries(b.states.children??{});
    const opaque=entry.count!==3||
      entries.some(([,tag])=>![1,2,3,8].includes(tag.type)||tag.value===undefined)||b.version.type!==3;
    const types=entries.length&&b.name.value!==jigsawBlock?Object.fromEntries(entries.map(([k,v])=>[k,v.type])):undefined;
    if(transfer&&opaque)valid(entry.end!-entry.start<4<<20);
    view.palette.push({name:String(b.name.value),states,version:Number(b.version.value),...(types?{types}:{}),...(opaque?{opaque:true,payload:data.subarray(entry.start,entry.end).toString('base64')}:{})});
  }
  const floats=new Map<string,Node>();
  if(view.entities&&view.entities<=512){
    // Limit optional actor inspection independently of the ordinary read path.
    const plan={identifier:true,Pos:true,Rotation:true,CustomName:true} as const;
    try{
      const rows=readCompound(data,{structure:{entities:{'*':plan}}},structureBytes).structure.children!.entities.children!;
      view.actors=Object.values(rows).map(({children,count:fields},i)=>{
        const actor:NonNullable<StructureView['actors']>[number]={};
        const prefix='actor.'+i+'.';
        if(!children)return actor;
        for(const [key,field] of [['identifier','identifier'],['CustomName','customName']] as const){
          const tag=children[key];
          if(tag?.type===8){actor[field]=String(tag.value);strings.set(prefix+field,tag);}
        }
        for(const [key,field,count] of [['Pos','position',3],['Rotation','rotation',2]] as const){
          const tag=children[key];
          if(tag?.type!==9||tag.count!==count||tag.subtype!==5)continue;
          const values=Array.from({length:count},(_,j)=>data.readFloatLE(tag.start+5+4*j));
          if(!values.every(Number.isFinite))continue;
          actor[field]=values;floats.set(prefix+field,tag);
        }
        if(actor.identifier&&actor.position&&actor.rotation&&fields===Object.keys(children).length)
          actor.simple=true;
        return actor;
      });
    }catch{ /* Unknown entity encodings remain byte-preserved and count-only. */ }
  }
  const starts:number[]=[];
  if (volume<=structureCellLimit) view.layers=[];
  for (let layer=0;layer<2;layer++) {
    const list=indices.children?.[layer];
    valid(list?.type===9 && list.subtype===3 && list.count===volume);
    const start=list.start+5;
    starts.push(start);
    const cells:number[]|undefined=view.layers?[]:undefined;
    for (let i=0;i<volume;i++) {
      const n=data.readInt32LE(start+4*i);
      valid(n>=-1 && n<view.palette.length);
      cells?.push(n);
    }
    if (cells) view.layers!.push(cells);
  }
  const storage=new Map<number,Node>();
  const positions=p.block_position_data;
  valid(!positions || positions.type===10);
  for (const [k,row] of Object.entries(positions?.children??{})) {
    const index=Number(k);
    valid(/^\d+$/.test(k) && index>=0 && index<volume && row.type===10);
    view.protected.push(index);
    const b=row.children?.block_entity_data?.children;
    if (b?.LootTable?.type===8 && typeof b.LootTable.value==='string') {
      strings.set('loot.'+view.loot.length,b.LootTable);
      view.loot.push(b.LootTable.value);
    }
    if (b?.id?.value!=='JigsawBlock'){
      if(b?.id?.type===8){
        const detail:NonNullable<StructureView['blockEntities']>[number]={index,id:String(b.id.value)};
        if(b.LootTable?.type===8)detail.loot=view.loot.length-1;
        if(b.Items?.type===9)detail.items=b.Items.count;
        if(detail.id==='ShulkerBox'&&b.facing?.type===1&&b.facing.value!==1)detail.facing=Number(b.facing.value);
        if(b.CustomName?.type===8){
          detail.customName=String(b.CustomName.value);
          strings.set('container.'+index,b.CustomName);
        }
        storage.set(index,row.children!.block_entity_data);
        (view.blockEntities??=[]).push(detail);
      }else (view.blockEntities??=[]).push({index,id:''});
      continue;
    }
    const connector:StructureView['connectors'][number]={index};
    for (const key of ['target_pool','name','target','final_state','joint'] as const) {
      const node=b[key];
      if (node?.type!==8) continue;
      connector[key]=String(node.value);
      strings.set('jigsaw.'+index+'.'+key,node);
    }
    view.connectors.push(connector);
  }
  if(inspect)readStorage(view,storage);
  // A full rebuild is only available when the canonical encoder reproduces
  // every byte, including tag order, root name, tag widths and payloads.
  if (view.layers && !view.entities && newStructureSize(view.size)) {
    try {
      const layout=canonicalLayout(view);
      if (isDeepStrictEqual({...view,layout:true},layout) && encodeLayout(layout).equals(data)) view.layout=true;
    } catch { /* Any unrepresentable fields retain the offset-only editor. */ }
  }
  // Standard Bedrock exports can have a different root name, tag order or
  // packed versions. Only splice the two Int lists when no side data can
  // refer to cell indices. Never normalize the surrounding compounds.
  if(!view.layout&&view.layers&&newStructureSize(size)&&!view.entities&&
    document.count===4&&root.structure.count===3&&s.palette.count===1&&
    s.palette.children!.default.count===(positions?2:1)&&!positions?.count&&
    palette.subtype===10)view.resizable=true;
  // Relative order survives variable-width item and loot edits, byte offsets do not.
  const order=positionOrder(positions);
  if(!view.layout&&view.layers)for(const port of view.connectors){
    port.payload={index:port.index,id:'JigsawBlock'};
  }
  if(!view.layout&&view.layers)for(const b of [...view.blockEntities??[],...view.connectors.flatMap(c=>c.payload?[c.payload]:[])]){

    const n=positions!.children![b.index];
    b.order=order.get(n.start);
    const at=structurePosition(size,b.index).map((x,k)=>x+origin[k]);
    try{describePosition(data.subarray(n.start,n.end),b,at,size,origin);}
    catch{b.native=data.subarray(n.start,n.end).toString('base64');b.fixed=true;}
  }
  return {view,storage,positions,positionEnd:s.palette.children!.default.end!-1,strings,starts,floats,palette,sizeAt:root.size.start+5,originAt:root.structure_world_origin.start+5};
}
export function readStructure(data:Buffer,transfer=false) {
  const {view}=decode(data,transfer);
  const text=structureText(view);
  limit(Buffer.byteLength(text)<=4*1024*1024);
  return {view,text};
}

// The language service uses this with its own disposable disk snapshot.
export function checkStructureEdits(view:StructureView,candidate:StructureView,
  used=new Set(view.protected.flatMap(i=>view.layers?.map(l=>l[i])??[])),
  editString?:(key:string,name:string)=>void,editIndex?:(layer:number,index:number,n:number)=>void,
  editFloats?:(key:string,values:number[])=>void,patchStorage?:Parameters<typeof checkStorage>[2]) {
  if (view.layout&&!candidate.blockEntities?.some(b=>b.native)&&candidate.layout) {
    allowed(isDeepStrictEqual(canonicalLayout(candidate),candidate));
    return;
  }
  if(view.resizable&&(!isDeepStrictEqual(view.size,candidate.size)||!isDeepStrictEqual(view.origin,candidate.origin))){
    Object.assign(view,resizePlan(view,candidate.size,candidate.origin).view);
  }
  // A native import cannot opt into the canonical writer by setting a flag.
  // Undoing a pasted raw record can legitimately return to a canonical projection.
  const restoring=!!view.blockEntities?.some(r=>r.native)||view.connectors.some(c=>c.payload)||view.palette.some(b=>b.payload);
  const changed=positionChange(view,candidate);
  const locked=new Set(candidate.connectors.map(c=>c.index));
  allowed(locked.size===candidate.connectors.length);
  if(changed){
    for(const c of candidate.connectors)allowed(candidate.palette[candidate.layers?.[0]?.[c.index]??-1]?.name===jigsawBlock);
    view.connectors=candidate.connectors;
    used.clear();
  }
  if(changed){
    const ids=candidate.blockEntities?.map(b=>b.index)??[];
    allowed(new Set(ids).size===ids.length&&ids.every(i=>Number.isInteger(i)&&(candidate.layers?.[0]?.[i]??-1)>=0&&!locked.has(i))&&
      isDeepStrictEqual(candidate.protected,[...locked,...ids].sort((a,b)=>a-b)));
    if(ids.length)view.blockEntities=candidate.blockEntities;
    else delete view.blockEntities;
    view.protected=candidate.protected;view.loot=candidate.loot;
    if(view.resizable)delete view.resizable;
  }
  for(const b of view.blockEntities??[])for(const layer of view.layers??[])used.delete(layer[b.index]);
  // An empty secondary layer is encoded as -1 even over a block entity. It
  // does not designate a protected palette member in other cells.
  used.delete(-1);
  const exchange=(key:string,name:unknown)=>{
    if (!structureBlock(name)) throw failure('native.nbtName');
    editString?.(key,name);
    return name;
  };
  const rename=(key:string,old:string|undefined,next?:string)=>{
    if(old===next)return old;
    allowed(old!==undefined&&typeof next==='string'&&next.length<=256&&!next.includes('\0'));
    editString?.(key,next);
    return next;
  };
  view.blockEntities?.forEach((b,i)=>{
    const next=candidate.blockEntities?.[i]?.customName;
    if(next!==b.customName){
      allowed(['Chest','Barrel','ShulkerBox'].includes(b.id));
      b.customName=rename('container.'+b.index,b.customName,next);
    }
  });
  view.actors?.forEach((a,i)=>{
    const next=candidate.actors?.[i],prefix='actor.'+i+'.';
    allowed(next);
    if(a.customName!==next.customName)a.customName=rename(prefix+'customName',a.customName,next.customName);
    if(a.identifier!==next.identifier){
      allowed(a.simple&&a.identifier&&structureBlock(next.identifier));
      a.identifier=exchange(prefix+'identifier',next.identifier);
    }
    for(const field of ['position','rotation'] as const){
      const old=a[field],values=next[field];
      if(isDeepStrictEqual(old,values))continue;
      allowed(old&&Array.isArray(values)&&values.length===old.length&&values.every((n,k)=>
        Number.isFinite(n)&&Math.fround(n)===n&&(n===old[k]||(field==='position'?
          n>=view.origin[k]&&n<view.origin[k]+view.size[k]:Math.abs(n)<=(k?90:360)))));
      a[field]=values;editFloats?.(prefix+field,values);
    }
  });
  allowed(Array.isArray(candidate.palette));
  if(view.palette.length!==candidate.palette.length){
    allowed(view.layers&&candidate.palette.length<=2048);
    for(let i=view.palette.length;i<candidate.palette.length;i++){
      const row=candidate.palette[i];
      allowed(row.opaque?originalBlock(row):isDeepStrictEqual(row,layoutBlock(row)));
      view.palette.push(row);
    }
    // The binary writer checks that any removed tail consists solely of exact
    // writer rows. This makes undo across a save reversible without deleting opaque data.
    view.palette.length=candidate.palette.length;
  }
  view.palette.forEach((b,i)=>{
    const name=candidate?.palette?.[i]?.name;
    if (b.name!==name) {
      allowed(!used.has(i) && !b.opaque && name!=='minecraft:jigsaw');
      b.name=exchange('block.'+i,name);
    }
  });
  view.connectors.forEach((v,i)=>{
    for (const key of ['target_pool','name','target','final_state'] as const) {
      const next=candidate?.connectors?.[i]?.[key];
      if (next!==v[key]) {
        allowed(v[key]!==undefined);
        if ((key==='name'||key==='target') && next==='') {
          v[key]=next;
          editString?.('jigsaw.'+v.index+'.'+key,next);
        } else {
          allowed(key!=='final_state' || next!=='minecraft:jigsaw');
          v[key]=exchange('jigsaw.'+v.index+'.'+key,next);
        }
      }
    }
  });
  if(!changed&&!checkStorage(view,candidate,patchStorage))view.loot.forEach((value,i)=>{
    const next=candidate?.loot?.[i];
    if (next===value) return;
    if (typeof next!=='string' || next.length>256 || !/^loot_tables\/(?:[\w.-]+\/)*[\w.-]+\.json$/.test(next) ||
        next.includes('..') || next.includes('/./')) throw failure('native.path');
    editString?.('loot.'+i,next);
    view.loot[i]=next;
  });
  view.layers?.forEach((layer,j)=>layer.forEach((v,i)=>{
    const next=candidate?.layers?.[j]?.[i];
    if (v===next) return;
    allowed(next!==undefined && Number.isInteger(next) && next>=-1 && next<view.palette.length &&
      (locked.has(i)===(j===0&&view.palette[next]?.name===jigsawBlock)||j===1&&locked.has(i)&&next===-1)&&
      (!used.has(next)||safeOverlay(view.palette[next])||locked.has(i)));
    layer[i]=next;
    editIndex?.(j,i,next);
  }));
  if(!candidate.layout)delete view.layout;
  else if(restoring&&isDeepStrictEqual(canonicalLayout(candidate),candidate))view.layout=true;
  if(!candidate.resizable)delete view.resizable;
  allowed(isDeepStrictEqual(view,candidate));
}

// Patch fixed-width cell values and selected string payloads at their original offsets.
// A re-read of the candidate must match the entire proposed projection before writing.
export function updateStructure(data:Buffer,candidate:StructureView,rules?:StateContext) {
  const {view,storage,positions,positionEnd,strings,starts,floats,palette,sizeAt,originAt}=decode(data);
  if(rules)checkSceneChanges(view,candidate,rules);
  if (view.layout&&!candidate.blockEntities?.some(b=>b.native)&&candidate.layout) {
    checkStructureEdits(view,candidate);
    const written=encodeLayout(canonicalLayout(candidate));
    allowed(isDeepStrictEqual(readStructure(written).view,candidate));
    return written;
  }
  const changes:{start:number;end:number;insert:Buffer}[]=[];
  const updated=Buffer.from(data);
  const reshape=view.resizable&&!isDeepStrictEqual(view.size,candidate.size);
  const originalCount=view.layers?.[0].length??0;
  if(view.palette.length!==candidate?.palette?.length){
    const n=candidate?.palette?.length;
    allowed(Array.isArray(candidate?.palette)&&n<=2048&&palette.subtype===10);
    const first=Math.min(n,view.palette.length);
    const start=palette.children?.[first]?.start??palette.end!;
    const previous=view.palette.slice(first);
    allowed(data.subarray(start,palette.end).equals(Buffer.concat(previous.map(encodeBlock))));
    const rows=candidate.palette.slice(first).map(row=>{
      allowed(row.opaque?originalBlock(row):isDeepStrictEqual(layoutBlock(row),row));
      return encodeBlock(row);
    });
    updated.writeInt32LE(n,palette.start+1);
    changes.push({start,end:palette.end!,insert:Buffer.concat(rows)});
  }
  if(positionChange(view,candidate)){
    const next=new Map(candidate.blockEntities?.map(b=>[b.index,b]));
    const ordered:{order:number;data:Buffer}[]=[];
    for(const c of candidate.connectors){
      ordered.push({order:c.payload?.order??Number.MAX_SAFE_INTEGER,data:encodePort(candidate,c)});
    }
    const oldByIndex=new Map(view.blockEntities?.map(b=>[b.index,b]));
    for(const b of next.values()){
      const original=oldByIndex.get(b.index),node=positions?.children?.[b.index];
      const sameLoot=b.loot===undefined||view.loot[b.loot]===candidate.loot[b.loot];
      const keep=node&&sameLoot&&isDeepStrictEqual(b,original);
      const raw=keep?data.subarray(node.start-3-String(b.index).length,node.end):encodeStorage(candidate,b);
      ordered.push({order:b.order??Number.MAX_SAFE_INTEGER,data:raw});
    }
    const chunks=ordered.sort((a,b)=>a.order-b.order).map(row=>row.data);
    changes.push(positions?{start:positions.start,end:positions.end!,insert:compound(...chunks)}:
      {start:positionEnd,end:positionEnd,insert:tag(10,'block_position_data',compound(...chunks))});
  }
  const used=new Set<number>();
  for (const start of starts) for (const cell of view.protected) used.add(data.readInt32LE(start+4*cell));
  checkStructureEdits(view,candidate,used,(key,name)=>{
    const old=strings.get(key);
    allowed(old);
    changes.push({start:old.start,end:old.start+2+data.readUInt16LE(old.start),insert:string(name)});
  },(j,i,next)=>{if(!reshape)updated.writeInt32LE(next,starts[j]+4*i);},(key,values)=>{
    const field=floats.get(key);
    allowed(field);
    values.forEach((n,i)=>updated.writeFloatLE(n,field.start+5+4*i));
  },(old,next,before,after)=>{
    const entity=storage.get(old.index)!;
    const replace=(key:string,value?:Buffer)=>{
      const node=entity.children![key],end=node?.end??entity.end!-1;
      changes.push({start:node?node.start-3-Buffer.byteLength(key):end,end,insert:value??Buffer.alloc(0)});
    };
    if(!isDeepStrictEqual(old.container?.stacks,next.container?.stacks)){
      const items=Object.values(entity.children!.Items?.children??{});
      replace('Items',itemList(next.container!.stacks,s=>{
        const previous=items.find(r=>r.children?.Slot.value===s.slot&&r.children?.Name.value===s.name&&r.children?.Damage.value===s.damage);
        if(!previous)return encodeStack(s);
        const bytes=Buffer.from(data.subarray(previous.start,previous.end));
        bytes.writeInt8(s.count,previous.children!.Count.start-previous.start);
        return bytes;
      }));
    }
    if(before!==after)replace('LootTable',after===undefined?undefined:tag(8,'LootTable',string(after)));
  });
  if(view.resizable){
    view.size.forEach((n,i)=>updated.writeInt32LE(n,sizeAt+4*i));
    view.origin.forEach((n,i)=>updated.writeInt32LE(n,originAt+4*i));
    if(reshape)view.layers!.forEach((layer,j)=>{
      const insert=Buffer.alloc(4+layer.length*4);
      insert.writeInt32LE(layer.length);
      layer.forEach((n,i)=>insert.writeInt32LE(n,4+i*4));
      changes.push({start:starts[j]-4,end:starts[j]+originalCount*4,insert});
    });
  }
  const parts:Buffer[]=[];
  let cursor=0;
  for (const row of changes.sort((a,b)=>a.start-b.start)) {
    allowed(cursor<=row.start);
    parts.push(updated.subarray(cursor,row.start),row.insert);
    cursor=row.end;
  }
  parts.push(updated.subarray(cursor));
  const result=Buffer.concat(parts);
  const round=readStructure(result).view;
  // Never grant full layout editing to an imported file whose extra tags still require preservation.
  if(candidate.layout)allowed(round.layout);
  const semantic=(v:StructureView)=>({...v,layout:undefined,resizable:undefined,
    connectors:v.connectors.map(({payload,...c})=>c),
    blockEntities:v.blockEntities?.map(({native,fixed,order,...b})=>b)});
  allowed(isDeepStrictEqual(semantic(round),semantic(candidate)));
  return result;
}

export function newStructure(size:unknown=[3,1,3],block='minecraft:cobblestone') {
  if (!newStructureSize(size)) throw failure('native.nbtSize');
  return encodeLayout(layoutView(size,block));
}
function encodeBlock(b:StructureView['palette'][number]){
  if(b.opaque)return originalBlock(b);
  return compound(tag(8,'name',string(b.name)),
    tag(10,'states',compound(...Object.entries(b.states).map(([k,n])=>{
      const type=(b as {types?:Record<string,number>}).types?.[k]??(typeof n==='string'?8:3);
      if(type===8)return tag(type,k,string(String(n)));
      valid(type===1||type===2||type===3);
      const size=[0,1,2,4][type],data=Buffer.alloc(size);
      data.writeIntLE(Number(n),0,size);
      return tag(type,k,data);
    }))),
    tag(3,'version',int(b.version)));
}
export function storageCompound(view:StructureView,b:CellRecord){
  const position=(i:number)=>structurePosition(view.size,i).map((n,k)=>n+view.origin[k]);
  const [x,y,z]=position(b.index),c=b.container!;
  const fields=[tag(8,'id',string(b.id)),tag(3,'x',int(x)),tag(3,'y',int(y)),tag(3,'z',int(z)),tag(1,'isMovable',Buffer.of(1))];
  if(b.port){
    const p=b.port;
    return compound(...fields,tag(8,'name',string(p.name!)),tag(8,'target',string(p.target!)),
      tag(8,'target_pool',string(p.target_pool!)),tag(8,'joint',string(p.joint!)),tag(8,'final_state',string(p.final_state!)),
      tag(3,'selection_priority',int(0)),tag(3,'placement_priority',int(0)));
  }
  if(!c){
    if(b.id==='Comparator')fields.push(tag(3,'OutputSignal',int(0)));
    if(b.id==='Bed')fields.push(tag(1,'color',Buffer.of(14)));
    if(b.id==='PistonArm')fields.push(tag(1,'State',Buffer.of(0)),tag(1,'NewState',Buffer.of(0)),
      tag(1,'Sticky',Buffer.of(Number(view.palette[view.layers![0][b.index]].name==='minecraft:sticky_piston'))),
      tag(5,'Progress',int(0)),tag(5,'LastProgress',int(0)),
      ...['AttachedBlocks','BreakBlocks'].map(k=>tag(9,k,Buffer.concat([Buffer.of(3),int(0)]))));
    return compound(...fields);
  }
  if(b.id==='Chest'||b.id==='Barrel')fields.push(tag(1,'Findable',Buffer.of(0)));
  if(b.id==='ShulkerBox')fields.push(tag(1,'facing',Buffer.of(b.facing??1)));
  if(c.pair!==undefined){
    const pair=position(c.pair);
    fields.push(tag(3,'pairx',int(pair[0])),tag(3,'pairz',int(pair[2])));
    fields.push(tag(1,'pairlead',Buffer.of(Number(!!c.lead))));
  }
  fields.push(itemList(c.stacks));
  if(b.loot!==undefined)fields.push(tag(8,'LootTable',string(view.loot[b.loot])),tag(3,'LootTableSeed',int(0)));
  return compound(...fields);
}
function positionOrder(positions?:{children?:Record<string,{start:number}>}){
  return new Map(Object.values(positions?.children??{}).map(r=>r.start).sort((a,b)=>a-b).map((start,i)=>[start,i]));
}
function positionChange(a:StructureView,b:StructureView){
  const shape=(v:StructureView)=>v.blockEntities?.map(r=>[r.index,r.id,r.native,r.facing,partner(r),leader(r)]);
  const ports=(v:StructureView)=>v.connectors.map(c=>[c.index,c.payload?.native]);
  return !isDeepStrictEqual(ports(a),ports(b))||!isDeepStrictEqual(shape(a),shape(b));
}
function encodePort(view:StructureView,c:StructureView['connectors'][number]){
  return encodeStorage(view,{...c.payload,id:'JigsawBlock',index:c.index,port:c});
}
function encodeStorage(view:StructureView,b:CellRecord){
  if(b.native){
    const at=(i:number)=>structurePosition(view.size,i).map((x,k)=>x+view.origin[k]);
    const p=partner(b);
    return tag(10,String(b.index),unpackPosition(b,at(b.index),p===undefined?undefined:at(p),b.loot===undefined?undefined:view.loot[b.loot]));
  }
  return tag(10,String(b.index),compound(tag(10,'block_entity_data',storageCompound(view,b))));
}
export function encodeLayout(view:StructureView) {
  const size=view.size;
  const list=(type:number,count:number,...values:Buffer[])=>Buffer.concat([Buffer.from([type]),int(count),...values]);
  const vector=(values:number[])=>list(3,3,...values.map(int));
  const volume=size[0]*size[1]*size[2];
  const layers=list(9,2,...view.layers!.map(cells=>{
    const layer=Buffer.alloc(volume*4);
    cells.forEach((n,i)=>layer.writeInt32LE(n,i*4));
    return list(3,volume,layer);
  }));
  const palette=view.palette.map(encodeBlock);
  const positions=view.connectors.map(c=>encodePort(view,c));
  for(const b of view.blockEntities??[])positions.push(encodeStorage(view,b));
  const records=compound(tag(9,'block_palette',list(10,palette.length,...palette)),tag(10,'block_position_data',compound(...positions)));
  const body=compound(tag(9,'block_indices',layers),tag(9,'entities',list(10,0)),
    tag(10,'palette',compound(tag(10,'default',records))));
  return tag(10,'',compound(tag(3,'format_version',int(1)),tag(9,'size',vector(size)),
    tag(10,'structure',body),tag(9,'structure_world_origin',vector(view.origin))));
}
export function importStructure(encoded:string) {
  limit(typeof encoded==='string' && encoded.length<=4*Math.ceil(structureBytes/3));
  const buffer=Buffer.from(encoded,'base64');
  valid(buffer.toString('base64')===encoded);
  return buffer;
}
