import {applyEdits,findNodeAtLocation,parseTree,type Edit,type Node} from 'jsonc-parser';
import {checkVersion,object,resourceJson,versionNumber} from '../bedrock';
import {stackData,stackObservation} from '../compatibility/stackEvidence';
import {context,release,type TargetLike} from '../compatibility/target';
import {vanillaDecision} from '../compatibility/vanilla';
import {failure} from '../../../i18n';
import {asList,format,isTag,projectRecipe,reference,type Data,type Value} from './model';

type Path=(string|number)[];
export interface VariantGroup { raw:string;flat:string;proof:string;paths:Path[] }

// Only recipe slots and the item form of unlock are eligible. Extension
// fields with the same property names must survive untouched.
export function recipeVariants(json:Data,target:TargetLike) {
  const ctx=context(target),fmt=format(json.format_version);
  if (!release(ctx.version) || checkVersion(fmt,ctx.version) || versionNumber(fmt)<versionNumber('1.20.0')) return [];
  let recipe;
  try { recipe=projectRecipe(json); } catch {return [];}
  if (!recipe.craft && recipe.type!=='furnace') return [];
  const groups=new Map<string,VariantGroup>(),visited=new Set<string>();
  function add(value:Value|undefined,path:Path) {
    const token=JSON.stringify(path);
    if (visited.has(token) || !value || isTag(value) ||
      object(value) && (typeof value.item!=='string' || Object.hasOwn(value,'functions'))) return;
    visited.add(token);
    const {key,flat,proof,sample}=stackObservation(ctx,reference(value),'recipe',stackData(value));
    if (!flat || !proof || !sample || !vanillaDecision(ctx,flat).allowed) return;
    if (!groups.has(key)) groups.set(key,{raw:key,flat,proof,paths:[]});
    groups.get(key)!.paths.push(path);
  }
  for (const slot of recipe.slots) if (!slot.potion) add(slot.value,[recipe.key,...slot.path]);
  const unlock=recipe.data.unlock;
  asList(unlock).forEach((value,i)=>{
    if (object(value) && !Object.hasOwn(value,'context')) add(value,[recipe.key,'unlock',...Array.isArray(unlock)?[i]:[]]);
  });
  return [...groups.values()];
}

// Remove just the data member and a comma. jsonc-parser's pretty-printer
// would also lay out neighbouring extensions and could discard comments.
function removeData(source:string,node:Node,edits:Edit[]) {
  const property=node.parent,children=property?.parent?.children;
  if (node.type!=='number' || !property || !children || children.length<2) throw failure('native.noVariant');
  const i=children.indexOf(property);
  if (i<0) throw failure('native.noVariant');
  const left=children[i===0?0:i-1],right=children[i===0?1:i];
  const gap=source.slice(left.offset+left.length,right.offset);
  if (!/^\s*,\s*$/.test(gap) || !/^"(?:[^"\\]|\\.)+"\s*:\s*$/.test(source.slice(property.offset,node.offset)))
    throw failure('native.noVariant');
  const from=i===0?property.offset:left.offset+left.length;
  const to=i===0?right.offset:property.offset+property.length;
  edits.push({offset:from,length:to-from,content:''});
}
export function flattenRecipe(text:string,target:TargetLike,variant:string) {
  const source=text.replace(/^\uFEFF/,'');
  const groups=recipeVariants(resourceJson(source),target).filter(g=>variant==='*' || variant===g.raw);
  const tree=parseTree(source),edits:Edit[]=[];
  if (!tree || !groups.length) throw failure('native.noVariant');
  for (const group of groups) for (const path of group.paths) {
    const node=findNodeAtLocation(tree,path);
    const item=node?.type==='object'?findNodeAtLocation(node,['item']):node;
    if (item?.type!=='string') throw failure('native.noVariant');
    edits.push({offset:item.offset,length:item.length,content:JSON.stringify(group.flat)});
    const data=node?.type==='object' && findNodeAtLocation(node,['data']);
    if (data) removeData(source,data,edits);
  }
  const result=applyEdits(source,edits);
  resourceJson(result);
  return text.slice(0,text.length-source.length)+result;
}

// A recipe occurrence alone is not a valid command argument. Use a
// confirmed target name or omit the action if it would discard aux data.
export function giveForRecipe(value:Value|undefined,target:TargetLike) {
  if (!value || isTag(value)) return;
  const raw=reference(value);
  const {id,aux,sample,flat,alias}=stackObservation(target,raw,'recipe',stackData(value));
  if (typeof aux!=='undefined' && (!sample || !flat)) return;
  const item=flat??alias??id;
  if (!/^[\w.-]+:[\w./-]+$/.test(item) || item.startsWith('minecraft:') && !vanillaDecision(target,item).allowed) return;
  return '/give @s '+item;
}
