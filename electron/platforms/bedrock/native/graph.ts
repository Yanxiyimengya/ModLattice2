import { msg, type Message } from '../../../i18n';
import type { ReferenceGraph, Definition, Use } from '../references/graph';
import { isCarver, isNative } from './registry';
import {multiIssue,stateIssues} from './blockDescriptor';
import { sampleKeys } from '../compatibility/catalogKeys';

export interface GraphFinding {
  path:string;
  field:(string|number)[];
  message:Message;
  level:'warning'|'error';
}

// Catalogs and pack builders call this with their own exact snapshot. External
// packs may supply missing definitions. Only proven collisions block packaging.
export function graphFindings(graph:ReferenceGraph, warn?:(finding:GraphFinding)=>void) {
  const findings:GraphFinding[]=[];
  const edges=new Map<string,Use[]>();
  const names=new Map<string,Definition>();
  const carvers=new Map<string,string>(),rules:Use[]=[];
  const key=(v:Definition)=>v.type+'\0'+v.id;
  const reported=new Set<string>();
  const shapes:Definition[]=[];
  const catalogSounds=new Map<string,string>();
  for (const file of graph.files.values()) if (file.kind==='blockCatalog') {
    for (const use of file.uses) if (use.type==='blockSound') catalogSounds.set(String(use.field[0]),use.value);
  }
  const add=(point:Definition,message:Message,hard=false)=>{
    if (!hard) warn?.({path:point.path,field:point.field,message,level:'warning'});
    if (!hard && findings.length>=1000) return;
    findings.push({path:point.path,field:point.field,message,level:hard?'error':'warning'});
  };
  for (const file of graph.files.values()) {
    if (file.atlasEntries) for (const use of file.uses) {
      if (use.type==='texture' && graph.active(use) && graph.resolveUse(use).length>1) add(use,msg('native.textureChoices'));
    }
    if (file.kind==='block') {
      for (const use of file.uses) if (use.type==='blockSound') {
        const value=use.from && catalogSounds.get(use.from.id);
        if (value) add(use,msg('native.blockSoundPriority',{id:value}));
        if (!graph.resolveUse(use).length && !sampleKeys(graph.target,'blockSound').has(use.id))
          add(use,msg('native.unresolved',{type:use.type,id:use.value}));
      }
      for (const use of file.uses) if (use.type==='voxelShape') {
        if (use.id.startsWith('minecraft:')) continue;
        const local=graph.resolveUse(use);
        if (!local.length) add(use,msg('native.unresolved',{type:use.type,id:use.value}));
        else if (use.field.at(-1)==='minecraft:collision_box' && graph.files.get(local[0].path)?.clipsCollision)
          add(use,msg('native.shapeClamp'));
      }
    }
    if (!isNative(file.kind) && file.kind!=='model') continue;
    for (const d of file.definitions) {
      if (d.type==='voxelShape' && !d.id.startsWith('minecraft:')) shapes.push(d);
      const k=key(d);
      if (names.has(k)) add(d,msg('errors.duplicateId',{id:d.id}),true);
      names.set(k,d);
      if (d.type==='feature' && isCarver(file.featureRoot)) carvers.set(k,d.id);
      if (d.type==='feature' && !graph.used(d.type,d.id)) add(d,msg('native.orphan'));
      if (d.type==='uiScreen' && !graph.used(d.type,d.id)) add(d,msg('native.uiCatalog'));
    }
    for (const use of file.uses) {
      if (!graph.active(use)) continue;
      const local=graph.resolveUse(use);
      if (use.type==='feature' && file.placementPass && local.length===1) {
        if (file.placementPass!=='pregeneration_pass') rules.push(use);
        if (file.placementPass.includes('underground') && graph.files.get(local[0].path)?.featureRoot==='minecraft:tree_feature')
          add({...use,field:['minecraft:feature_rules','conditions','placement_pass']},msg('native.ruleTree'));
      }
      if (use.type==='structure' && file.featureGround!==undefined && local.length===1) {
        const height=graph.files.get(local[0].path)?.structureHeight;
        if (height!==undefined && height>0 && file.featureGround>=height)
          add({...use,field:['minecraft:structure_template_feature','ground_level']},
            msg('native.featureClamped',{level:height-1}));
      }
      if (use.from && use.type===use.from.type && ['camera','feature','templatePool','model','blockSound'].includes(use.type) &&
        (use.type!=='templatePool' || use.field.at(-1)==='fallback') && local.length===1) {
        const k=key(use.from);
        const next=edges.get(k)??[];
        next.push(use);
        edges.set(k,next);
      }
      if (use.type==='block' && (use.states!==undefined || use.multi) && local.length===1 && !use.id.startsWith('minecraft:')) {
        const specs=graph.files.get(local[0].path)?.blockStates;
        const issue=use.multi && multiIssue(use.id,use.multi,specs);
        if (issue) add(use,issue,true);
        const path=[...use.field.slice(0,-1),'states'];
        if (specs && use.states!==undefined) for (const issue of stateIssues(use.id,use.states,specs,false)) {
          add({...use,field:issue.key===undefined?path:[...path,issue.key]},issue.message,!issue.warning);
        }
      }
      const type=use.type;
      const sound=type==='sound'||type==='namedSound'||type==='blockSound'||type==='musicDefinitions'||type==='terrain';
      if (sound && sampleKeys(graph.target,type).has(use.id)) continue;
      if (local.length || !sound && use.id.startsWith('minecraft:') ||
        !sound && !isNative(use.type) && !['block','stack','loot','item','model'].includes(use.type) ||
        ['block','stack','item'].includes(use.type) && !use.id.includes(':')) continue;
      const token=use.path+'\0'+key(use);
      if (!reported.has(token)) add(use,msg('native.unresolved',{type:use.type,id:use.value}));
      reported.add(token);
    }
  }
  if (shapes.length>=4500) add(shapes[0],msg('native.shapeBudget',{count:shapes.length}));
  // Propagate one concrete example up the dependency graph once, including
  // conditional paths. A misplaced branch is advisory, even in a cycle.
  if (carvers.size && rules.length) {
    const parents=new Map<string,string[]>();
    for (const [parent,uses] of edges) for (const use of uses) if (use.type==='feature') {
      const child=key(use),refs=parents.get(child)??[];
      refs.push(parent);
      parents.set(child,refs);
    }
    for (const [child,id] of carvers) for (const parent of parents.get(child)??[])
      if (!carvers.has(parent)) carvers.set(parent,id);
    for (const use of rules) {
      const id=carvers.get(key(use));
      if (id) add({...use,field:['minecraft:feature_rules','conditions','placement_pass']},msg('native.ruleCarver',{id}));
    }
  }
  // Iterative tri-color traversal handles very long chains and convergent DAGs.
  const done=new Set<string>();
  for (const start of edges.keys()) {
    if (done.has(start)) continue;
    const stack=[{key:start,n:0}];
    const visiting=new Map([[start,0]]);
    while (stack.length) {
      const top=stack.at(-1)!;
      const edge=edges.get(top.key)?.[top.n++];
      if (!edge) {
        done.add(top.key);
        visiting.delete(top.key);
        stack.pop();
        continue;
      }
      const k=key(edge);
      const at=visiting.get(k);
      if (at!==undefined) {
        const ids=stack.slice(at,at+8).map(row=>names.get(row.key)?.id).concat(edge.id).join(' → ');
        add(edge,msg('native.loop',{ids}),edge.type==='camera' || edge.type==='templatePool' || edge.type==='model' || edge.type==='blockSound');
      } else if (!done.has(k)) {
        visiting.set(k,stack.length);
        stack.push({key:k,n:0});
      }
    }
  }
  return findings;
}
