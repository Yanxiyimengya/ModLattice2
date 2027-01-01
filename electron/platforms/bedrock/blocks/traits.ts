import { read as readField, record, text } from '../../../serialization/values';
import {msg,type Message} from '../../../i18n';
import {capability} from '../compatibility/bedrock';
import {versionNumber,type Context} from '../compatibility/target';
import {Check,list,obj} from '../native/check';
import {blockKey,cardinal,multi,multiPart,partCount,placement,sixteen} from './state';
import type {Change,Data} from './materials';

export const directions=['up','down','north','south','east','west'] as const;
export const movementTypes=['immovable','popped'] as const;
export interface MultiEdit {
  direction:typeof directions[number]|'remove';
  parts?:number;
  movement?:typeof movementTypes[number];
}
const movable='minecraft:movable';
const vertical=(value:unknown)=>value==='up'||value==='down';
const single=(values:unknown,state:string)=>Array.isArray(values) && values.length===1 && values[0]===state;
export const multiCapability=(ctx:Context,direction:unknown)=>capability(ctx,vertical(direction)?'block.multi_block':'block.multi_block.horizontal');

// A multi-block is one BP/blocks definition. Its parts are a built-in state,
// never additional IDs, structures or user-defined description.states.
export function traitFindings(body:Data,ctx:Context) {
  const c=new Check(ctx);
  const traits=record(readField(body,'description','traits'));
  const path=[blockKey,'description','traits'];
  const direction=record(traits[placement]);
  if (list(direction?.enabled_states).includes(sixteen)) {
    const at=[...path,placement];
    c.gate([...at,'enabled_states'],'block.sixteen_way_rotation',true);
    if (direction.y_rotation_offset!==undefined) c.gate([...at,'y_rotation_offset'],'block.sixteen_way_rotation.y_rotation_offset',true);
  }
  const data=record(traits[multi]);
  if (readField(body.description,'states',multiPart)!==undefined)
    c.add([blockKey,'description','states',multiPart],msg('native.multiEnabled'));
  if (traits[multi]===undefined) return c.findings;
  const p=[...path,multi];
  const upDown=vertical(data?.direction);
  const validDirection=directions.some(k=>k===data.direction);
  c.gate(p,!validDirection || upDown?'block.multi_block':'block.multi_block.horizontal',true);
  c.one([...p,'direction'],data?.direction,directions);
  if (!single(data?.enabled_states,multiPart)) c.add([...p,'enabled_states'],msg('native.multiEnabled'));
  if (data?.parts!==undefined) {
    if (!Number.isInteger(data.parts)) c.add([...p,'parts'],msg('native.range',{min:2,max:4}));
    else if (partCount(data.parts)!==data.parts) c.add([...p,'parts'],msg('native.multiClamped',{count:partCount(data.parts)}),true);
  }
  const modern=versionNumber(ctx.version)>=versionNumber('1.26.40');
  if (modern) for (const key of Object.keys(traits)) {
    if (key!==multi && !(key===placement && single(direction?.enabled_states,cardinal)))
      c.add([...path,key],msg('native.multiTraits'));
  }
  const base=body.components;
  if (!movementTypes.some(mode=>readField(base,movable,'movement_type')===mode))
    c.add([blockKey,'components',movable,'movement_type'],msg('native.multiMovement'));
  const conflict=(at:(string|number)[],name:string)=>c.add([...at,name],msg('native.multiConflict',{name}));
  function components(row:unknown,at:(string|number)[],permutation:boolean) {
    if (!obj(row)) return;
    if (modern && row['minecraft:block_entity']!==undefined) conflict(at,'minecraft:block_entity');
    if (modern && readField(row['minecraft:geometry'],'n_way_visual_rotation')!==undefined)
      conflict([...at,'minecraft:geometry'],'n_way_visual_rotation');
    if (permutation) {
      const blocked=[movable,'minecraft:placement_filter'];
      if (versionNumber(ctx.version)>=versionNumber('1.26.20')) blocked.push('minecraft:replaceable','minecraft:random_offset');
      if (upDown) blocked.push('minecraft:precipitation_interactions');
      for (const key of blocked) if (row[key]!==undefined) conflict(at,key);
    } else if (!upDown && row['minecraft:random_offset']!==undefined)
      c.add([...at,'minecraft:random_offset'],msg('native.multiOffset'));
  }
  components(base,[blockKey,'components'],false);
  list(body.permutations).forEach((row,i)=>components(readField(row,'components'),[blockKey,'permutations',i,'components'],true));
  return c.findings;
}

type Plan={changes:Change[];problem?:Message;notice?:Message};
export function multiPlan(body:Data,ctx:Context,edit:MultiEdit):Plan {
  const denied=(problem:Message):Plan=>({changes:[],problem});
  const desc=body?.description,traits=readField(desc,'traits'),old=readField(traits,multi);
  const at=['description','traits',multi];
  if (!obj(desc) || traits!==undefined&&!obj(traits) || old!==undefined&&!obj(old) ||
      body.components!==undefined&&!obj(body.components)) return denied(msg('blocks.invalid'));
  if (edit.direction==='remove') {
    if (!old || edit.parts!==undefined || edit.movement!==undefined) return denied(msg('blocks.invalid'));
    if (list(body.permutations).some(row=>text(readField(row,'condition'))?.includes(multiPart)))
      return denied(msg('blocks.inUse'));
    // Retain the movement policy. It may predate the trait.
    return {changes:[{keys:at,value:undefined}]};
  }
  const decision=multiCapability(ctx,edit.direction);
  if (!decision.allowed) return denied(decision.reason??msg('blocks.invalid'));
  if (!directions.includes(edit.direction) || edit.parts!==undefined &&
      (!Number.isInteger(edit.parts) || edit.parts!==partCount(edit.parts)) ||
      edit.movement!==undefined && !movementTypes.includes(edit.movement)) return denied(msg('blocks.invalid'));
  const changes:Change[]=[];
  const next:Data={...old,direction:edit.direction,...(edit.parts!==undefined?{parts:edit.parts}:{})};
  if (!old) {
    next.enabled_states=[multiPart];
    changes.push({keys:at,value:next});
  } else {
    for (const key of ['direction','parts']) if (next[key]!==old[key])
      changes.push({keys:[...at,key],value:next[key]});
  }
  const base=body.components??{},move=base[movable];
  if (move!==undefined&&!obj(move)) return denied(msg('native.multiMovement'));
  const movement=edit.movement??(move?.movement_type===undefined?'immovable':move.movement_type);
  if (move?.movement_type!==movement) changes.push({keys:['components',movable,'movement_type'],value:movement});
  const candidate={...body,description:{...desc,traits:{...traits,[multi]:next}},
    components:{...base,[movable]:{...move,movement_type:movement}}};
  const issues=traitFindings(candidate,ctx);
  const failure=issues.find(i=>i.level==='error');
  if (failure) return denied(failure.message);
  return {changes,notice:issues[0]?.message};
}
