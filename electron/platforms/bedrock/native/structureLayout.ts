import {canonicalStorage} from './containers';
import {failure} from '../../../i18n';
import {resourceDecision} from '../compatibility/resources';
import {compatibleLayers,safeOverlay,type StateContext} from '../world/stateRules';
import {SceneModel,structureVolume} from '../world/sceneModel';
import type {Vec} from '../world/types';
import {newStructureSize,structureBlock,structureIndex,structurePosition,structureCellLimit,type StructureView} from './structureView';

// Packed block state versions, not manifest engine targets. These exact
// stateless and horizontal Jigsaw layouts occur in Creator structures.
export const baseVersion=18095650;
export const jointVersion=18163713;
export const jigsawBlock='minecraft:jigsaw';
export const directions={north:2,south:3,west:4,east:5} as const;
export type Direction=keyof typeof directions;
export const layoutActions=['palette','fill','connector','updateConnector','removeConnector','resize','state','water'] as const;
export type LayoutAction={
  action:typeof layoutActions[number];
  block?:string;
  from?:number[];
  to?:number[];
  layer?:number;
  palette?:number;
  facing?:Direction;
  joint?:'aligned'|'rollable';
  size?:number[];
  origin?:number[];
  confirmCrop?:boolean;
  state?:string;
  valueJson?:string;
  enabled?:boolean;
  name?:string;
  target?:string;
  targetPool?:string;
  finalState?:string;
};
const cap=2048;
const safeId=(v:unknown)=>structureBlock(v) && !v.includes('//') && !v.endsWith('/');
const plain=(name:string)=>({name,states:{},version:baseVersion});
const connector=(facing_direction:number)=>({name:jigsawBlock,states:{facing_direction,rotation:0},version:jointVersion});
function requireSafe(v:unknown):asserts v {
  if (!v) throw failure('native.lockedNBT');
}
function position(size:number[],point?:number[]) {
  if (!Array.isArray(point) || point.length!==3 || !point.every((n,i)=>Number.isInteger(n) && n>=0 && n<size[i]))
    throw failure('native.boundsNBT');
  return point;
}
export function layoutView(size:number[],floor:string):StructureView {
  if (!newStructureSize(size)) throw failure('native.nbtSize');
  if (!safeId(floor) || floor===jigsawBlock) throw failure('native.nbtName');
  const volume=size[0]*size[1]*size[2];
  const layers=[Array<number>(volume).fill(-1),Array<number>(volume).fill(-1)];
  for (let x=0;x<size[0];x++) for (let z=0;z<size[2];z++) layers[0][structureIndex(size,x,0,z)]=0;
  return {format_version:1,size,origin:[0,0,0],entities:0,palette:[plain(floor),plain('minecraft:air')],
    protected:[],connectors:[],loot:[],layout:true,layers};
}

export function validOrigin(origin:number[],size:number[]){
  return Array.isArray(origin)&&origin.length===3&&origin.every((n,i)=>
    Number.isInteger(n)&&n>=-2147483648&&n+size[i]-1<=2147483647);
}
// New palette entries must be fully representable. Original, opaque rows are never rebuilt.
export function layoutBlock(b:StructureView['palette'][number]){
  requireSafe(b&&safeId(b.name)&&!b.opaque);
  if(b.name===jigsawBlock){
    const face=b.states?.facing_direction;
    requireSafe(typeof face==='number'&&Number.isInteger(face)&&face>=2&&face<=5);
    return connector(face);
  }
  requireSafe(b.states&&typeof b.states==='object'&&!Array.isArray(b.states));
  const keys=Object.keys(b.states);
  if(!keys.length)return plain(b.name);
  requireSafe(keys.length<=64&&Number.isInteger(b.version)&&b.version>0&&b.version<=2147483647);
  const types:Record<string,number>={};
  for(const key of keys){
    const t=b.types?.[key],value=b.states[key];
    requireSafe(/^[\w.:-]{1,150}$/.test(key)&&key!=='__proto__'&&t!==undefined&&(
      t===8?typeof value==='string'&&value.length<=511:
      typeof value==='number'&&Number.isInteger(value)&&(
        t===1?value>=-128&&value<=127:t===2?value>=-32768&&value<=32767:t===3&&value>=-2147483648&&value<=2147483647)));
    types[key]=t;
  }
  return {name:b.name,states:b.states,version:b.version,types};
}

// Build the only projection shape that the small-template writer can encode.
// The binary caller compares this with the submitted projection AND the
// complete original byte sequence before allowing a rebuild.
export function canonicalLayout(v:StructureView) {
  requireSafe(newStructureSize(v?.size) && v.entities===0 && Array.isArray(v.palette) && v.palette.length>=2 &&
    v.palette.length<=cap && Array.isArray(v.connectors) && v.connectors.length<=cap && Array.isArray(v.layers) && v.layers.length===2);
  const [x,y,z]=v.size,volume=x*y*z;
  requireSafe(validOrigin(v.origin,v.size));
  const palette=v.palette.map(layoutBlock);
  const links=new Set<number>();
  const connectors=v.connectors.map(c=>{
    requireSafe(c && Number.isInteger(c.index) && c.index>=0 && c.index<volume && !links.has(c.index) &&
      (safeId(c.name)||c.name==='') && (safeId(c.target)||c.target==='') && safeId(c.target_pool) && safeId(c.final_state) &&
      c.final_state!==jigsawBlock);
    links.add(c.index);
    return {index:c.index,name:c.name,target:c.target,target_pool:c.target_pool,final_state:c.final_state,joint:c.joint==='aligned'?'aligned':'rollable'};
  }).sort((a,b)=>a.index-b.index);
  for (const [layer,cells] of v.layers.entries()) {
    requireSafe(Array.isArray(cells) && cells.length===volume);
    for (let i=0;i<cells.length;i++) {
      const n=cells[i];
      requireSafe(Number.isInteger(n) && n>=-1 && n<palette.length &&
        (palette[n]?.name===jigsawBlock)===(layer===0 && links.has(i)) && !(layer===1 && links.has(i) && n!==-1));
    }
  }
  const result:StructureView={format_version:1,size:v.size,origin:v.origin,entities:0,palette,
    protected:connectors.map(c=>c.index),connectors,loot:[],layout:true,layers:v.layers};
  const storage=canonicalStorage(v);
  if(storage.records.length){
    result.blockEntities=storage.records;result.loot=storage.loot;
    result.protected=[...result.protected,...storage.records.map(b=>b.index)].sort((a,b)=>a-b);
  }
  return result;
}

const fields:Record<LayoutAction['action'],string[]>={
  palette:['block'],fill:['from','to','layer','palette'],connector:['from','facing','name','target','targetPool','finalState','joint'],
  updateConnector:['from','facing','name','target','targetPool','finalState','joint'],
  resize:['size','origin','confirmCrop'],state:['from','state','valueJson'],water:['from','enabled'],
  removeConnector:['from'],
};
// Keep local coordinates fixed. Only the high faces move. Never crop a protected record.
export function resizePlan(v:StructureView,size:number[],origin:number[]){
  if(!newStructureSize(size)||!validOrigin(origin,size))throw failure('native.nbtSize');
  requireSafe((v.layout||v.resizable)&&v.layers&&v.entities===0);
  const layers=[Array<number>(size[0]*size[1]*size[2]).fill(-1),Array<number>(size[0]*size[1]*size[2]).fill(-1)];
  const remap=(i:number)=>{
    const [x,y,z]=structurePosition(v.size,i);
    return x<size[0]&&y<size[1]&&z<size[2]?structureIndex(size,x,y,z):-1;
  };
  let removed=0;
  for(let i=0;i<v.layers[0].length;i++){
    const target=remap(i);
    if(target<0){
      if(v.palette[v.layers[0][i]]?.opaque||!safeOverlay(v.palette[v.layers[1][i]]))throw failure('native.boundsProtected');
      if(v.layers.some(l=>l[i]!==-1))removed++;
    }else for(let j=0;j<2;j++)layers[j][target]=v.layers[j][i];
  }
  if(v.protected.some(i=>remap(i)<0))throw failure('native.boundsProtected');
  const connectors=v.connectors.map(c=>({...c,index:remap(c.index)}));
  const view={...v,size,origin,layers,connectors,protected:v.protected.map(remap)};
  if(v.blockEntities)view.blockEntities=v.blockEntities.map(b=>{
    const next={...b,index:remap(b.index)};
    if(b.container?.pair!==undefined)next.container={...b.container,pair:remap(b.container.pair)};
    return next;
  });
  return {removed,view};
}
// One operation yields one projection revision for both UI and agent callers.
// A fill is all-or-nothing, including over imported block entities.
export function changeLayout(v:StructureView,op:LayoutAction,rules?:StateContext):StructureView {
  requireSafe(v?.layers && Array.isArray(v.layers[0]) && Array.isArray(v.layers[1]) && Array.isArray(v.palette) &&
    Array.isArray(v.connectors) && Array.isArray(v.protected) && Array.isArray(v.size));
  const volume=v.size.reduce((n,k)=>n*k,1);
  requireSafe(v.size.length===3 && v.size.every(n=>Number.isInteger(n) && n>0) && volume<=structureCellLimit &&
    v.layers[0].length===volume && v.layers[1].length===volume);
  requireSafe(op && typeof op.action==='string' && Object.hasOwn(fields,op.action) &&
    Object.keys(op).every(k=>k==='action'||fields[op.action].includes(k)));
  if (!['fill','state','water'].includes(op.action) && !v.layout && !(op.action==='resize'&&v.resizable)) throw failure('native.originalLayout');
  if(rules&&/connector/i.test(op.action))requireSafe(resourceDecision(rules.target,'jigsaw').allowed);
  if(op.action==='resize'){
    const plan=resizePlan(v,op.size??v.size,op.origin??v.origin);
    if(plan.removed&&op.confirmCrop!==true)throw failure('native.boundsProtected');
    return plan.view;
  }
  if(op.action==='updateConnector'){
    const p=position(v.size,op.from),i=structureIndex(v.size,p[0],p[1],p[2]);
    const old=v.connectors.find(c=>c.index===i);
    requireSafe(old);
    const facing=(Object.keys(directions) as Direction[]).find(d=>directions[d]===v.palette[v.layers![0][i]]?.states.facing_direction);
    return changeLayout(changeLayout(v,{action:'removeConnector',from:p}),{
      action:'connector',from:p,facing:op.facing??facing,name:op.name??old.name,target:op.target??old.target,
      targetPool:op.targetPool??old.target_pool,finalState:op.finalState??old.final_state,
      joint:op.joint??(old.joint==='aligned'?'aligned':'rollable')});
  }
  const next:StructureView={...v,palette:[...v.palette],protected:[...v.protected],
    connectors:[...v.connectors],layers:v.layers.map(row=>row.slice())};
  if (op.action==='palette') {
    if (!structureBlock(op.block) || !safeId(op.block) || op.block===jigsawBlock) throw failure('native.nbtName');
    if (v.palette.some(b=>b.name===op.block && !Object.keys(b.states).length)) throw failure('native.paletteDuplicate');
    next.palette.push(plain(op.block));
  } else {
    const a=position(v.size,op.from);
    const index=structureIndex(v.size,a[0],a[1],a[2]);
    const locked=new Set(v.protected);
    if(op.action==='state'||op.action==='water'){
      const m=new SceneModel(structureVolume(v),v,undefined,0,rules);
      if(op.action==='state'){
        requireSafe(op.state&&typeof op.valueJson==='string');
        m.commit(m.state(a as Vec,op.state,JSON.parse(op.valueJson)));
      }else{
        requireSafe(typeof op.enabled==='boolean');
        m.commit(m.water(a as Vec,op.enabled));
      }
      return m.projection();
    }else if (op.action==='fill') {
      const b=position(v.size,op.to??a),layer=op.layer??0,n=op.palette;
      requireSafe((layer===0||layer===1) && typeof n==='number' && Number.isInteger(n) && n>=-1 &&
        n<v.palette.length && v.palette[n]?.name!==jigsawBlock && (n===-1 || !v.protected.some(i=>v.layers!.some(l=>l[i]===n))));
      if(layer===0&&rules&&!v.connectors.some(c=>structurePosition(v.size,c.index).every((x,k)=>
          x>=Math.min(a[k],b[k])&&x<=Math.max(a[k],b[k])))){
        const m=new SceneModel(structureVolume(v),v,undefined,0,rules);
        m.commit(m.fill([a as Vec,b as Vec],n===-1?'remove':'fill',n+1));
        return m.projection();
      }
      const low=a.map((n,i)=>Math.min(n,b[i])),high=a.map((n,i)=>Math.max(n,b[i]));
      for(let x=low[0];x<=high[0];x++) for(let y=low[1];y<=high[1];y++) for(let z=low[2];z<=high[2];z++) {
        const i=structureIndex(v.size,x,y,z);
        const main=v.palette[v.layers[0][i]],extra=v.palette[v.layers[1][i]];
        if(locked.has(i)||main?.opaque||!compatibleLayers(rules,main,extra)||
          !compatibleLayers(rules,layer===0?v.palette[n]:main,layer===1?v.palette[n]:extra))throw failure('native.boundsProtected');
        next.layers![layer][i]=n;
      }
    } else if (op.action==='removeConnector') {
      requireSafe(locked.has(index) && next.connectors.some(c=>c.index===index));
      next.layers![0][index]=-1;
      next.protected=next.protected.filter(i=>i!==index);
      next.connectors=next.connectors.filter(c=>c.index!==index);
    } else {
      if (locked.has(index) || v.layers[1][index]!==-1) throw failure('native.boundsProtected');
      requireSafe(op.facing && Object.hasOwn(directions,op.facing));
      requireSafe(op.joint===undefined||op.joint==='aligned'||op.joint==='rollable');
      const face=directions[op.facing];
      const link={index,name:op.name??'',target:op.target??'',target_pool:op.targetPool??'minecraft:empty',
        joint:op.joint??'rollable',final_state:op.finalState??'minecraft:air'};
      if (!(link.name===''||safeId(link.name)) || !(link.target===''||safeId(link.target)) ||
        !safeId(link.target_pool) || !safeId(link.final_state) || link.final_state===jigsawBlock) throw failure('native.nbtName');
      let n=next.palette.findIndex(b=>b.name===jigsawBlock && b.states.facing_direction===face);
      if (n<0) n=next.palette.push(connector(face))-1;
      next.layers![0][index]=n;
      next.protected.push(index);
      next.protected.sort((l,r)=>l-r);
      next.connectors.push(link);
      next.connectors.sort((l,r)=>l.index-r.index);
    }
  }
  if (next.layout && (next.palette.length>cap || next.connectors.length>cap)) throw failure('native.largeNBT');
  return next;
}
