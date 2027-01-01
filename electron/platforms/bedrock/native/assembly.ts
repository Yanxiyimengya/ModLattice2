import { read as readField } from '../../../serialization/values';
import type {Facts,ReferenceGraph} from '../references/graph';
import {list,word} from './check';
import {poolChoices,type PoolChoice} from './jigsaw';
import {structureId} from './registry';

interface Connector {cell:number;name:string;target:string;pool:string}
interface Piece {id:string;weight:number;processor?:string}
export type AssemblyNode=
  | {kind:'structureSet';starts:{id:string;weight:number}[]}
  | {kind:'jigsaw';start:string;name:string;aliases:Map<string,PoolChoice[]>;partial:Set<string>}
  | {kind:'templatePool';fallback:string;pieces:Piece[]}
  | {kind:'structure';connections:Connector[]};

export type AssemblyRelation='structure'|'start'|'element'|'fallback'|'connect'|'processor'|'empty';
export interface AssemblyRow {
  source:string;
  from:string;
  relation:AssemblyRelation;
  id:string;
  path?:string;
  status:'local'|'unresolved'|'ambiguous'|'nameMismatch'|'empty';
  name?:string;
  matches?:number;
  cell?:number;
  weight?:number;
  alias?:string;
  group?:PoolChoice['group'];
  scope?:string;
  depth:number;
  repeated?:boolean;
}
export interface AssemblyReport {rows:AssemblyRow[];truncated:boolean}

const text=(v:unknown)=>word(v)?v:'';
const weight=(v:unknown)=>typeof v==='number' && Number.isFinite(v)?v:1;
// Keep only the fields needed to follow a connection. Source text and NBT
// stay in the catalog cache. Unknown extensions are not interpreted as edges.
export function assemblyNode(kind:Facts['kind'],body:unknown):AssemblyNode|undefined {
  if (!body) return;
  switch(kind) {
    case 'structureSet': return {kind,starts:list(readField(body,'structures')).flatMap(v=>{
      const id=readField(v,'structure');
      return word(id)?[{id,weight:weight(readField(v,'weight'))}]:[];
    })};
    case 'jigsaw': {
      const aliases=new Map<string,PoolChoice[]>(),partial=new Set<string>();
      const seen=new Map<number,Map<string,Set<number>>>();
      for (const option of poolChoices(readField(body,'pool_aliases'))) {
        const key=option.alias;
        if (!key) continue;
        if (!aliases.has(key)) aliases.set(key,[]);
        aliases.get(key)!.push(option);
        const g=option.group;
        if (!g) continue;
        if (!seen.has(g.set)) seen.set(g.set,new Map());
        const bindings=seen.get(g.set)!;
        if (!bindings.has(key)) bindings.set(key,new Set());
        bindings.get(key)!.add(g.index);
      }
      // A group which does not bind a particular alias leaves its original
      // pool as another possible route. Do not draw it as a certain replacement.
      for (const [index,bindings] of seen) for (const [key,set] of bindings)
        if (set.size<list(readField(body,'pool_aliases',index,'groups')).length) partial.add(key);
      return {kind,start:text(readField(body,'start_pool')),name:text(readField(body,'start_jigsaw_name')),aliases,partial};
    }
    case 'templatePool': return {kind,fallback:text(readField(body,'fallback')),
      pieces:list(readField(body,'elements')).flatMap((row):Piece[]=>{
        const e=readField(row,'element'), location=readField(e,'location');
        if (readField(e,'element_type')==='minecraft:empty_pool_element') return [{id:'',weight:weight(readField(row,'weight'))}];
        return readField(e,'element_type')==='minecraft:single_pool_element' && word(location)
          ? [{id:structureId(location),weight:weight(readField(row,'weight')),processor:text(readField(e,'processors'))}]:[];
      })};
    case 'structure': return {kind,connections:list(readField(body,'connectors')).flatMap(v=>{
      const cell=readField(v,'index');
      return typeof cell==='number' && Number.isInteger(cell) ? [{cell,name:text(readField(v,'name')),
        target:text(readField(v,'target')),pool:text(readField(v,'target_pool'))}] : [];
    })};
  }
}

type Scope=Extract<AssemblyNode,{kind:'jigsaw'}> & {path:string};
interface Step {file:Facts;scope?:Scope;depth:number;name?:string}
const maxRows=320;
// This is an inventory of static candidates, not the placement algorithm.
// A pool can be reused with several target names or different alias scopes.
// Expand each combination once, retain every incoming edge, and stop at a cap.
export function traceAssembly(graph:ReferenceGraph,path:string):AssemblyReport|undefined {
  const file=graph.files.get(path);
  if (!file?.assembly) return;
  const rows:AssemblyRow[]=[],pending:Step[]=[{file,depth:0}];
  const visited=new Set<string>([JSON.stringify([path,'',''])]);
  const names=new Map<string,Map<string,number>>();
  let truncated=false;
  for (const step of pending) {
    if (truncated) break;
    const current=step.file,node=current.assembly;
    if (!node) continue;
    const scope=node.kind==='jigsaw'?{...node,path:current.path}:step.scope;
    const from=current.definitions[0]?.id??current.path;
    const add=(relation:AssemblyRelation,id:string,options:Partial<Pick<AssemblyRow,'alias'|'group'|'name'|'weight'|'cell'>>={})=>{
      if (rows.length>=maxRows) {truncated=true;return;}
      const edge:AssemblyRow={source:current.path,from,scope:scope?.path,depth:step.depth,relation,id,status:'unresolved',...options};
      rows.push(edge);
      if (relation==='empty' || (relation==='connect' || relation==='fallback') && id==='minecraft:empty') {
        edge.status='empty';
        return;
      }
      const kind=relation==='structure'?'jigsaw':relation==='element'?'structure':relation==='processor'?'processorList':'templatePool';
      const defs=graph.resolve(kind,id);
      if (defs.length!==1) { if (defs.length>1) edge.status='ambiguous'; return; }
      const next=graph.files.get(defs[0].path);
      if (!next || next.issue) return;
      edge.path=next.path;
      edge.status='local';
      if (!next.assembly) return;
      if (next.assembly.kind==='structure' && options.name) {
        let counts=names.get(next.path);
        if (!counts) {
          counts=new Map();
          for (const v of next.assembly.connections) if (v.name) counts.set(v.name,(counts.get(v.name)??0)+1);
          names.set(next.path,counts);
        }
        edge.matches=counts.get(options.name)??0;
        if (!edge.matches) { edge.status='nameMismatch'; return; }
      }
      const name=next.assembly.kind==='templatePool'?options.name:undefined;
      const key=JSON.stringify([next.path,scope?.path??'',name??'']);
      if (visited.has(key)) {edge.repeated=true;return;}
      visited.add(key);
      pending.push({file:next,scope,depth:step.depth+1,name});
    };
    switch(node.kind) {
      case 'structureSet':
        for (const row of node.starts) {
          add('structure',row.id,{weight:row.weight});
          if (truncated) break;
        }
        break;
      case 'jigsaw':
        if (node.start) add('start',node.start,{name:node.name||undefined});
        break;
      case 'templatePool':
        for (const row of node.pieces) {
          add(row.id?'element':'empty',row.id||'minecraft:empty_pool_element',{weight:row.weight,name:step.name});
          if (row.processor) add('processor',row.processor);
          if (truncated) break;
        }
        if (node.fallback) add('fallback',node.fallback,{name:step.name});
        break;
      case 'structure':
        for (const c of node.connections) {
          if (truncated) break;
          if (!c.pool) continue;
          const opts={cell:c.cell,name:c.target||undefined};
          const alternatives=scope?.aliases.get(c.pool);
          if (!alternatives || scope?.partial.has(c.pool)) add('connect',c.pool,opts);
          if (alternatives) for (const v of alternatives) {
            add('connect',v.target,{...opts,alias:c.pool,weight:v.weight,group:v.group});
            if (truncated) break;
          }
        }
        break;
    }
  }
  return {rows,truncated};
}
