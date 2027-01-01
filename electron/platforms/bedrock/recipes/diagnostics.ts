import {read} from '../../../serialization/values';
import { checkVersion, object, versionNumber } from '../bedrock';
import { diagnostic, EditorError, msg, type Text } from '../../../i18n';
import { DocumentFailure } from '../compatibility/report';
import { asList, baseId, format, isTag, projectRecipe, reference, rootOf, type Data } from './model';
import { capability } from '../compatibility/bedrock';
import { context, type TargetLike } from '../compatibility/target';
import {stackData} from '../compatibility/stackEvidence';
import {itemKey} from '../trade/references';
import { stackDecision } from '../compatibility/vanilla';
import { containers, brewingPotions, potionDecision, stationDecision, stations } from './presets';
import { acceptsSmithing, acceptsTrimTag, smithingHint, smithingRule } from './smithing';

export interface Issue { level: 'error' | 'warning'; path: (string|number)[]; message: Text; slot?: string }
const idPattern = /^(?:[\w.-]+:)?[\w./-]+$/;
const id = (s: unknown):s is string => typeof s === 'string' && idPattern.test(s);
export function checkRecipe(json: Data, input: TargetLike, resolve?: (id: string) => boolean,
    tagsFor?: (id: string) => readonly string[] | undefined) {
  const ctx = context(input,format(json?.format_version)), target = ctx.version;
  const issues: Issue[] = [];
  const add = (path: Issue['path'], message: Text, slot?: string, warning = false) =>
    issues.push({ path,message,slot,level:warning ? 'warning' : 'error' });
  const version = checkVersion(format(json?.format_version),target);
  if (version) add(['format_version'],version);
  let r;
  try { r = projectRecipe(json); }
  catch (e) {
    add([],diagnostic(e),undefined,e instanceof EditorError && e.detail.key === 'recipe.sourceOnly');
    return issues;
  }
  const {key, type, mode, data} = r;
  const name = read(data,'description','identifier');
  if (!id(name)) add([key,'description','identifier'],msg('recipe.identifier'));
  else if (!name.includes(':')) add([key,'description','identifier'],msg('recipe.identifier'),undefined,true);
  if (!Array.isArray(data.tags) || !data.tags.length || data.tags.some((t: unknown) => typeof t !== 'string' || !t.trim() || /\s/.test(t)))
    add([key,'tags'],msg('recipe.stations'));
  else for (const tag of data.tags) {
    if (tag === 'deprecated') continue;
    if (stations[type].includes(tag)) {
      const station = stationDecision(ctx,tag);
      if (!station.allowed) add([key,'tags'],station.reason!,undefined,station.status === 'unknown');
      continue;
    }
    const known = Object.values(stations).flat().includes(tag);
    add([key,'tags'],msg(known ? 'recipe.badStation' : 'recipe.customStation',{id:tag}),undefined,
      !known && r.craft);
  }
  if (data.priority !== undefined && !Number.isInteger(data.priority)) add([key,'priority'],msg('recipe.integer'));
  const check = (field:string, path:Issue['path'], legacy=false) => {
    const result = capability(ctx,'recipe.'+field);
    if (!version && result.reason) add(path,result.reason,undefined,legacy || result.status === 'unknown' || result.allowed);
  };
  check(type,['format_version']);
  if (data.unlock !== undefined) check('unlock',[key,'unlock'],true);
  if (data.assume_symmetry !== undefined) {
    if (type!=='shaped' || typeof data.assume_symmetry!=='boolean') add([key,'assume_symmetry'],msg('recipe.mirrorVersion'));
    else check('assume_symmetry',[key,'assume_symmetry']);
  }
  if (type === 'shaped') {
    if (!r.used && !r.inputs.some(s => s.symbol))
      add([key,'pattern'],msg('recipe.slotRequired',{slot:msg('recipe.ingredient')}),'in0');
    else if (!r.used || !object(data.key) || r.inputs.some(s => s.symbol && s.value === undefined))
      add([key,'pattern'],msg('recipe.pattern'));
    for (const char of Object.keys(data.key ?? {})) if (!r.inputs.some(s => s.symbol === char))
      add([key,'key',char],msg('recipe.unused',{id:char}),undefined,true);
  }
  if (type === 'shapeless' && (!r.used || r.used > (mode === 'stonecutter' ? 1 : mode === 'cartography_table' ? 2 : 9)))
    add([key,'ingredients'],msg('recipe.capacity'));
  const seen = new Set<string>();
  const engine = versionNumber(target);
  for (const slot of r.slots) {
    const value = slot.value, path = [key,...slot.path];
    const report = (message: Text, warn = false) => add(path,message,slot.id,warn);
    const rule = smithingRule(type,slot.role,engine);
    if (value === undefined || type.startsWith('smithing') && (value === null || value === '')) {
      if (type.startsWith('smithing')) report(msg('recipe.slotRequired',{slot:msg(rule?.label ?? 'recipe.result')}));
      else if (type.startsWith('brewing')) report(msg('recipe.slotRequired',{slot:msg(slot.role === 'reagent' ?
        'recipe.reagent' : slot.potion ? 'recipe.potionType' : 'recipe.bottles')}));
      else if (slot.output) report(msg('recipe.slotRequired',{slot:msg('recipe.result')}));
      else if (!r.craft) report(msg('recipe.required'));
      continue;
    }
    if (slot.symbol && seen.has(slot.symbol)) continue;
    if (slot.symbol) seen.add(slot.symbol);
    const ref = reference(value), item = baseId(ref);
    if (slot.potion) {
      if (typeof value !== 'string' || !/^minecraft:potion_type:[\w.-]+$/i.test(value)) report(msg('recipe.potion'));
      else if (!brewingPotions.includes(value.toLowerCase())) report(msg('recipe.unknown',{id:value}),true);
      else {
        const result = potionDecision(ctx,value.toLowerCase());
        if (result.reason && !version) report(result.reason,result.allowed || result.status === 'unknown');
      }
      continue;
    }
    if (!isTag(value) && (item.startsWith('minecraft:') || !item.includes(':'))) {
      const result = stackDecision(ctx,ref,'recipe',stackData(value));
      if (result.reason && (result.status!=='unknown' || !resolve)) report(result.reason,result.allowed || result.status==='unknown');
    }
    if (object(value) && !r.craft && !slot.tags || !object(value) && typeof value !== 'string') {
      report(msg('recipe.invalidRef')); continue;
    }
    if (object(value)) {
      if (value.count !== undefined && (!slot.counts && !(type === 'shapeless' && !slot.output && value.count === 1)
        || typeof value.count!=='number' || !Number.isInteger(value.count) || value.count <= 0 || value.count > 2147483647)) report(msg('recipe.quantity'));
      if (r.craft && value.data !== undefined) check('data',[...path,'data']);
      if (value.data !== undefined && !Number.isInteger(value.data)) report(msg('recipe.integer'));
      if (Object.hasOwn(value,'item') && Object.hasOwn(value,'tag')) report(msg('recipe.exclusive'));
      if (typeof (isTag(value) ? value.tag : value.item) !== 'string') { report(msg('recipe.invalidRef')); continue; }
    }
    if (isTag(value)) {
      if (!slot.tags) report(msg('recipe.tagUnsupported'),Array.isArray(data.tags) && data.tags.includes('deprecated'));
      if (!id(ref)) report(msg('recipe.invalidRef'));
      else if (rule && !acceptsTrimTag(rule,ref)) report(smithingHint(rule));
    } else if (!id(item) || (item !== ref && !r.craft && type !== 'furnace')) report(msg('recipe.invalidRef'));
    else if (type === 'brewing_container' && slot.role !== 'reagent' && !containers.includes(item))
      report(msg('recipe.container'));
    else if (rule && acceptsSmithing(rule,item,tagsFor?.(item)) === false) report(smithingHint(rule));
    else if (resolve && !resolve(itemKey(ref,ctx,stackData(value),'recipe')) && stackDecision(ctx,ref,'recipe',stackData(value)).source!=='samples') report(msg('recipe.unknown',{id:ref}),true);
  }
  asList(data.unlock).forEach((v,i) => {
    const path = Array.isArray(data.unlock) ? [key,'unlock',i] : [key,'unlock'];
    if (!object(v) || ![v.context,v.item,v.tag].some(x => typeof x === 'string' && x.length)) add(path,msg('recipe.unlockInvalid'));
    else if (typeof v.item==='string') {
      const result = v.item.startsWith('minecraft:') || !v.item.includes(':') ? stackDecision(ctx,v.item,'recipe',stackData(v)) : undefined;
      if (result?.reason && (result.status!=='unknown' || !resolve))
        add([...path,'item'],result.reason,undefined,result.allowed || result.status==='unknown');
      else if (resolve && !resolve(itemKey(v.item,ctx,stackData(v),'recipe')) && result?.source!=='samples') add(path,msg('recipe.unknown',{id:v.item}),undefined,true);
    }
  });
  return issues;
}

// Existing source owns omitted fields and exact numeric tokens, including an empty unlock list.
export function recipeForWrite(text: string, json: Data, target: TargetLike, ids: Set<string>) {
  validateRecipe(json,target,ids);
  return text;
}

export function validateRecipe(json: Data, target: TargetLike, ids?: Set<string>) {
  const findings = checkRecipe(json,target);
  const issue = findings.find(i => i.level === 'error');
  if (issue) throw new DocumentFailure(msg('errors.file',{path:issue.path.join('.') || msg('kind.recipe'),reason:issue.message}),findings);
  const name = read(json,rootOf(json),'description','identifier');
  if (ids && typeof name==='string' && name) {
    if (ids.has(name)) throw new EditorError(msg('errors.duplicateId',{id:name}));
    ids.add(name);
  }
  return findings;
}
