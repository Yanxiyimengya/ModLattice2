import { ProjectError, type JsonValue, type ProjectEdit, type ProjectSnapshot, type ResourceRecord } from './types';
import { patchScalar } from './json';
import { uuidPattern } from './paths';

// These are the portable meanings an adapter can bind to existing native
// fields. They are not a schema for the whole record. Imported values and
// unrelated plugin keys remain open JSON and are never normalized on read.
export type SharedExpression = number | string;
type Vector = readonly number[];
type ChannelValue = SharedExpression | readonly SharedExpression[];
export type SharedChannel = ChannelValue | Readonly<Record<string,ChannelValue | {
  readonly pre?: ChannelValue;
  readonly post?: ChannelValue;
  readonly lerp_mode?: string;
}>>;
export interface SharedCube {
  readonly origin?: Vector;
  readonly size?: Vector;
  readonly pivot?: Vector;
  readonly rotation?: Vector;
  readonly uv?: Vector | Readonly<Record<string,{readonly uv?:Vector; readonly uv_size?:Vector}>>;
  readonly mirror?: boolean;
  readonly inflate?: number;
}
export interface SharedBone {
  readonly name?: string;
  readonly parent?: string;
  readonly pivot?: Vector;
  readonly rotation?: Vector;
  readonly mirror?: boolean;
  readonly inflate?: number;
  readonly cubes?: readonly SharedCube[];
}
export interface SharedTrack {
  readonly rotation?: SharedChannel;
  readonly position?: SharedChannel;
  readonly scale?: SharedChannel;
}
export interface SharedState {
  readonly blendTime?: number;
  readonly transitions?: readonly (string | Readonly<Record<string,SharedExpression>>)[];
}
export interface SharedClip {
  readonly volume?: number | Vector;
  readonly pitch?: number | Vector;
  readonly weight?: number;
  readonly stream?: boolean;
}

interface Values {
  number:number; integer:number; positive:number; count:number; text:string; boolean:boolean;
  expression:SharedExpression; loop:string|boolean; list:readonly string[];
  offset:Vector; bones:readonly SharedBone[]; tracks:Readonly<Record<string,SharedTrack>>;
  states:Readonly<Record<string,SharedState>>; clips:readonly SharedClip[];
  algorithm:'nearest'|'bilinear'|'bicubic'; scale:number;
}
const fields = {
  item:{
    displayName:'text',maxStackSize:'count',maxDurability:'count',damage:'integer',glint:'boolean',
    handEquipped:'boolean',armorSlot:'text',armorProtection:'integer',nutrition:'integer',saturationModifier:'expression',
  },
  block:{displayName:'text',lightEmission:'integer',lightDampening:'integer',friction:'number',breakTime:'number',breakTicks:'number'},
  particle:{lifetime:'expression',color:'text'},
  entity:{
    health:'number',maxHealth:'number',movementSpeed:'number',attackDamage:'number',
    collisionWidth:'number',collisionHeight:'number',gravity:'boolean',collision:'boolean',
    spawnable:'boolean',summonable:'boolean',families:'list',
  },
  recipe:{resultCount:'count',pattern:'list'},
  model:{
    textureWidth:'positive',textureHeight:'positive',visibleWidth:'number',visibleHeight:'number',
    visibleOffset:'offset',bones:'bones',
  },
  animation:{duration:'number',loop:'loop',blendWeight:'expression',bones:'tracks'},
  controller:{initialState:'text',states:'states'},
  texture:{scale:'scale',algorithm:'algorithm'},
  audio:{loop:'boolean'},
  sound:{category:'text',clips:'clips'},
  translation:{locale:'text'},
} as const satisfies Record<string,Record<string,keyof Values>>;

type Table = typeof fields;
export type SharedKind = keyof Table;
export type SharedKey<K extends SharedKind> = K extends SharedKind ? keyof Table[K] & string : never;
export type SharedFields = {
  [K in SharedKind]: { readonly [P in keyof Table[K]]?: Values[Table[K][P] & keyof Values] }
};
type Segment = string | number;

function root(kind:SharedKind,key:unknown):key is SharedKey<SharedKind> {
  return typeof kind==='string' && Object.hasOwn(fields,kind) && typeof key==='string' && Object.hasOwn(fields[kind],key);
}
export function sharedField<K extends SharedKind>(kind:K,key:SharedKey<K>,...tail:Segment[]):Segment[] {
  if(!root(kind,key))throw new ProjectError('unknown-shared-field');
  return [key,...tail];
}

function leaf(container:JsonValue|undefined,part:Segment):JsonValue|undefined {
  if(!container || typeof container!=='object' || !Object.hasOwn(container,part))return;
  if(Array.isArray(container))return typeof part==='number' && Number.isSafeInteger(part) && part>=0 ? container[part] : undefined;
  return typeof part==='string' ? container[part] : undefined;
}

export function readShared<K extends SharedKind>(
  record:ResourceRecord,kind:K,key:SharedKey<K>,...tail:Segment[]
):JsonValue|undefined {
  return record.kind===kind ? readSharedPath(record,[key,...tail]) : undefined;
}

function known(kind:unknown):kind is SharedKind {
  return typeof kind==='string' && Object.hasOwn(fields,kind);
}

export function readSharedPath(record:ResourceRecord,path:readonly Segment[]):JsonValue|undefined {
  if(!Object.hasOwn(record,'kind') || !known(record.kind) || !Array.isArray(path) ||
      !root(record.kind,path[0]))return;
  const group=record.kind==='texture'?'import':'properties';
  if(!Object.hasOwn(record,group))return;
  let value:JsonValue|undefined=record[group];
  for(const part of path)value=leaf(value,part);
  return value;
}

// Validators describe editable leaves, not an import gate. A damaged field
// remains readable; another independent, well-formed field can still be edited.
type Rule = keyof Values | 'identity' | 'nonnegative' | 'mode';
const descriptions:Readonly<Record<SharedKind,Readonly<Record<string,keyof Values>>>>=fields;
const validIndex=(key:Segment)=>typeof key==='number' && Number.isSafeInteger(key) && key>=0;
const named=(key:Segment)=>typeof key==='string' && key.trim()!=='' && !key.includes('\0');
const numeric=(value:unknown):value is number=>
  typeof value==='number' && Number.isFinite(value) && Math.abs(value)<=Number.MAX_SAFE_INTEGER;

function accepts(rule:Rule,value:unknown,stored=false):boolean {
  switch(rule){
    case 'number':return numeric(value);
    case 'integer':return numeric(value)&&Number.isInteger(value);
    case 'nonnegative':return numeric(value)&&value>=0;
    case 'positive':return numeric(value)&&value>0;
    case 'count':return numeric(value)&&Number.isInteger(value)&&value>0;
    case 'text':return typeof value==='string'&&!value.includes('\0');
    case 'identity':return typeof value==='string'&&named(value);
    case 'boolean':return typeof value==='boolean';
    case 'expression':return numeric(value)||typeof value==='string'&&named(value);
    case 'loop':return typeof value==='boolean'||typeof value==='string'&&named(value);
    case 'mode':return value==='linear'||value==='catmullrom';
    case 'algorithm':return value==='nearest'||value==='bilinear'||value==='bicubic';
    case 'scale':return numeric(value)&&value>=0.1&&value<=(stored?10:4);
    default:return false;
  }
}

function ruleAt(record:ResourceRecord,kind:SharedKind,path:readonly Segment[]):Rule|undefined {
  const [key,...tail]=path;
  if (!root(kind,key))return;
  const category=descriptions[kind][key];
  const [first,second,third,fourth]=tail;
  const vector=(size:number,expression=false):Rule|undefined=>{
    const axis=path[path.length-1];
    if(!validIndex(axis))return;
    const values=readSharedPath(record,path.slice(0,-1));
    const rule=expression?'expression':'number';
    return Array.isArray(values)&&values.length===size&&values.every(v=>accepts(rule,v,true))?rule:undefined;
  };
  switch(category){
    case 'offset':return tail.length===1?vector(3):undefined;
    case 'list':return tail.length===1&&validIndex(first)?'text':undefined;
    case 'bones':{
      if(!validIndex(first))return;
      const cube=second==='cubes' && validIndex(third);
      const local=cube?tail.slice(3):tail.slice(1);
      const [name,face,uv]=local;
      if(typeof name!=='string')return;
      if(local.length===1){
        if(!cube&&(name==='name'||name==='parent'))return 'identity';
        if(name==='inflate')return 'number';
        if(name==='mirror')return 'boolean';
      }
      if(local.length===2&&(name==='pivot'||name==='rotation'||cube&&(name==='origin'||name==='size')))return vector(3);
      if(cube&&name==='uv'){
        if(local.length===2)return vector(2);
        if(local.length===4&&typeof face==='string'&&['north','east','south','west','up','down'].includes(face)
          && (uv==='uv'||uv==='uv_size'))return vector(2);
      }
      return;
    }
    case 'tracks':{
      if(!named(first)||!(second==='rotation'||second==='position'||second==='scale'))return;
      if(tail.length===2)return 'expression';
      if(tail.length===3&&validIndex(third))return vector(3,true);
      if(typeof third!=='string'||!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(third))return;
      if(tail.length===3)return 'expression';
      if(tail.length===4&&validIndex(fourth))return vector(3,true);
      if(tail.length===4&&fourth==='lerp_mode')return 'mode';
      if(fourth==='pre'||fourth==='post'){
        if(tail.length===4)return 'expression';
        if(tail.length===5)return vector(3,true);
      }
      return;
    }
    case 'states':
      if(!named(first))return;
      if(second==='blendTime'&&tail.length===2)return 'nonnegative';
      if(second!=='transitions'||!validIndex(third))return;
      if(tail.length===3)return 'identity';
      if(tail.length===4&&named(fourth))return 'expression';
      return;
    case 'clips':
      if(!validIndex(first))return;
      if(second==='stream'&&tail.length===2)return 'boolean';
      if(second==='weight'&&tail.length===2)return 'count';
      if(second==='volume'||second==='pitch'){
        if(tail.length===2)return 'nonnegative';
        if(tail.length===3&&vector(2))return 'nonnegative';
      }
      return;
    default:
      if(!tail.length)return key==='duration'?'nonnegative':category;
  }
}

export type SharedScalar=string|boolean|number;
export interface SharedEdit {
  readonly path:readonly Segment[];
  readonly value:SharedScalar;
}

function pathParts(path:readonly Segment[]):boolean {
  if(!Array.isArray(path)||path.length===0||path.length>12)return false;
  for(let i=0;i<path.length;i++){
    if(!Object.hasOwn(path,i)||!named(path[i])&&!validIndex(path[i]))return false;
  }
  return true;
}

// A bone name is also a link. Reject duplicate names, missing parents and
// cycles in affected hierarchies rather than guessing at a rename.
function verifyBones(record:ResourceRecord,updates:readonly SharedEdit[]) {
  const bones=readSharedPath(record,['bones']);
  if(!Array.isArray(bones))throw new ProjectError('invalid-shared-value');
  const names=bones.map(bone=>leaf(bone,'name')),parents=bones.map(bone=>leaf(bone,'parent'));
  for(const {path,value} of updates){
    if(path.length!==3||path[0]!=='bones'||typeof path[1]!=='number')continue;
    if(path[2]==='name')names[path[1]]=value;
    if(path[2]==='parent')parents[path[1]]=value;
  }
  const links=new Map<string,string|undefined>();
  for(const [i,name] of names.entries()){
    const parent=parents[i];
    if(typeof name!=='string'||!named(name)||links.has(name)||parent!==undefined&&typeof parent!=='string')
      throw new ProjectError('invalid-shared-bone');
    links.set(name,parent);
  }
  const done=new Set<string>();
  for(const node of links.keys()){
    const seen=new Set<string>();
    let cursor:string|undefined=node;
    while(cursor!==undefined&&!done.has(cursor)){
      if(!links.has(cursor)||seen.has(cursor))throw new ProjectError('invalid-shared-bone');
      seen.add(cursor);
      cursor=links.get(cursor);
    }
    for(const item of seen)done.add(item);
  }
}

// One edit per resource even when several leaves change. Pass the same base
// to ProjectStore.commit. The caller never supplies a destination file.
export function editSharedFields(base:ProjectSnapshot,id:string,kind:SharedKind,edits:readonly SharedEdit[]):ProjectEdit {
  if(typeof id!=='string'||!uuidPattern.test(id)||!known(kind)||!Array.isArray(edits)||!edits.length)
    throw new ProjectError('invalid-shared-edit');
  const content=base.content.get(id),asset=base.assets.get(id);
  const record=content??asset;
  const path=(content?'content/':'assets/')+id+'.json';
  let text=base.text.get(path);
  if(!record||content&&asset||record.id!==id||record.kind!==kind||text===undefined)
    throw new ProjectError('invalid-shared-owner',path);
  const group=kind==='texture'?'import':'properties';
  const seen=new Set<string>();
  let hierarchy=false;
  for(const edit of edits){
    if(!edit||!Object.hasOwn(edit,'path')||!Object.hasOwn(edit,'value')||!pathParts(edit.path))
      throw new ProjectError('invalid-shared-field',path);
    const field=edit.path, value=edit.value;
    const key=JSON.stringify(field);
    if(seen.has(key))throw new ProjectError('duplicate-shared-field',path);
    seen.add(key);
    const previous=readSharedPath(record,field),rule=ruleAt(record,kind,field);
    if(!rule||previous===undefined||!accepts(rule,previous,true)||!accepts(rule,value))
      throw new ProjectError('invalid-shared-value',path);
    if(kind==='model'&&field[0]==='bones'&&(field[2]==='name'||field[2]==='parent'))hierarchy=true;
    text=patchScalar(text,[group,...field],previous,value);
  }
  if(hierarchy)verifyBones(record,edits);
  return {path,text};
}

export function editShared(base:ProjectSnapshot,id:string,kind:SharedKind,path:readonly Segment[],value:SharedScalar):ProjectEdit {
  return editSharedFields(base,id,kind,[{path,value}]);
}
