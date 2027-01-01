import {blockSprite} from './blockSprite';
import {blockAliases,blockName} from '../../../electron/platforms/bedrock/compatibility/blockNames';
import {locale} from '../../../electron/i18n';
import { stackDecision, vanillaDecision, vanillaItems, vanillaNames } from '../../../electron/platforms/bedrock/compatibility/vanilla';
import { stackParts, type StackData, type StackRole } from '../../../electron/platforms/bedrock/compatibility/stackEvidence';
import type { Target } from '../../../electron/platforms/bedrock/compatibility/target';
import type { Catalog, Entry } from '../../../electron/platforms/bedrock/bedrock';
import type { Library } from '../../../electron/platforms/bedrock/loot/resources';
import type { ItemRef } from '../../../electron/platforms/bedrock/items/references';
import type { Resource } from '../loot/editor';
import { inventoryRow } from './inventory';
import { makeProvider, type Choice, type Selection } from './selection';

export function itemChoices(kind:ItemRef, target:Target, project:readonly Entry[], icons:Catalog['icons'],
  entries:readonly Resource[], external:Library|undefined) {
  if (kind==='icon') {
    const names=new Map(project.map(e=>[e.path,e.editorName]));
    return makeProvider(Object.entries(icons).map(([id,path])=>({
      id,name:names.get(path)??id,kind,type:kind,origin:'project' as const,path,aliases:[path],preview:path,
    })));
  }
  const rows:Choice[]=[];
  if (kind==='entity') {
    for (const e of project) if (e.id && e.kind==='entity' && !e.issue) rows.push({
      id:e.id,name:e.label,kind,type:kind,origin:'project',path:e.path,preview:e.path,aliases:[e.path],keywords:e.searchNames,
    });
    for (const e of external?.entities??[]) rows.push({...e,kind,type:kind,name:e.id,origin:'dependency'});
  } else {
    for (const e of entries) if (e.kind==='item' && e.origin!=='vanilla' && (kind==='stack'||e.sourceKind==='block'))
      rows.push(inventoryRow(e));
  }
  // A block existing in the block registry does not make it an item stack.
  // Only item registry members may be offered in an item-valued field.
  const ids=kind==='stack'?vanillaItems(target):vanillaNames(target,kind);
  const blocks=kind==='stack'?vanillaNames(target,'block'):undefined;
  const images=new Map(entries.filter(r=>r.origin==='vanilla' && r.kind==='item').map(r=>[r.id,r]));
  for (const id of ids) {
    const type=kind==='stack'?(blocks?.has(id)?'block':'item'):kind;
    const sprite=type==='block'?blockSprite(images,id):images.get(id);
    const label=type==='block'&&blockName(target,id);
    const aliases=type==='block'?blockAliases(target,id).aliases:[];
    rows.push({id,name:label?(locale()==='zh-CN'?label.zh:label.en):id.slice(10),aliases:[id.slice(10),...aliases],type,kind:type,origin:'vanilla',
      thumbnail:sprite?.image,baked:sprite?.baked,tags:sprite?.itemTags});
  }
  return makeProvider(rows);
}

// A missing external pack or a legacy name can still be entered manually.
// A known wrong registry, gated vanilla ID, tag or path cannot bypass selection.
export function validManualId(value:string,kind:ItemRef,target:Target,provider:Selection,
  project:readonly Entry[],external?:Library) {
  if (kind==='icon') return /^[^\s#/\\]+$/.test(value);
  if (!/^(?:[a-z0-9_.-]+:)?[a-z0-9_.-]+$/.test(value)) return false;
  return validRegistryId(value,kind,target,provider,project,external);
}

// Legacy data suffixes and retail aliases are role-specific. Never use these
// extra spellings in a component such as food.using_converts_to.
export function validStackInput(value:string,role:StackRole,target:Target,provider:Selection,
  project:readonly Entry[],external?:Library,data?:StackData) {
  if(!/^(?:[\w.-]+:)?[\w./-]+(?::-?\d+)?$/.test(value) || value.includes('..') || value.includes('//')) return false;
  const {id}=stackParts(value,data);
  if(id.startsWith('minecraft:')) {
    const check=stackDecision(target,value,role,data);
    if(!check.allowed && check.status!=='unknown') return false;
    if(check.source==='samples') return true;
  }
  return validRegistryId(id,'stack',target,provider,project,external);
}

function validRegistryId(value:string,kind:Exclude<ItemRef,'icon'>,target:Target,provider:Selection,
  project:readonly Entry[],external?:Library) {
  if (provider.exact(value)) return true;
  const full=value.includes(':')?value:'minecraft:'+value;
  if (provider.rows.some(row=>row.id===full) || project.some(row=>row.id===full) ||
      external?.entities?.some(row=>row.id===full) || external?.assets.some(row=>row.id===full)) return false;
  if (!full.startsWith('minecraft:')) return true;
  const decision=vanillaDecision(target,full,kind==='stack'?'item':kind);
  return decision.status==='unknown' && !(['item','block','entity'] as const).some(k=>vanillaNames(target,k).has(full));
}
