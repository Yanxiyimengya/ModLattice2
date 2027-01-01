import { isObject,record,finite } from '../../../serialization/values';
import { msg, type Message } from '../../../i18n';
import { capability, componentId, ruleFor } from '../compatibility/bedrock';
import type { Finding } from '../compatibility/inspect';
import { versionNumber, type Context } from '../compatibility/target';
import { vanillaDecision } from '../compatibility/vanilla';
import { branch, dedicated, itemLabel, itemNames, itemShapes, scalarValue, type Shape } from './catalog';
import { walkItemReferences, type Path } from './references';

const typeLabels = {
  integer:'components.typeInteger', number:'components.typeNumber', string:'components.typeString',
  boolean:'components.typeBoolean', object:'components.typeObject', array:'components.typeArray',
} as const;
function expected(types:readonly Shape['type'][]):Message {
  if (!types.length || types.some(type=>typeof type!=='string' || !type.trim()))
    return msg('components.missingType');
  const labels=types.map(type=>type && Object.hasOwn(typeLabels,type)
    ? msg(typeLabels[type]) : msg('components.typeNamed',{name:String(type)}));
  const type=labels.reduce((left,right)=>msg('components.eitherType',{left,right}));
  return msg('components.expectedType',{type});
}

// Keep the raw schema constraint available to tools. Translate only when the
// inspector, a language service or a package report renders the same finding.
type Rejection={constraint:string;message:Message};
function rejection(shape:Shape,value:unknown):Rejection|undefined {
  const s=branch(shape,value);
  if (!s) {
    const types=(shape.anyOf??[shape]).map(o=>o.type);
    return {constraint:types.join(' / ')||'type',message:expected(types)};
  }
  if (typeof value==='number') {
    if (!Number.isFinite(value) || s.type==='integer' && !Number.isInteger(value))
      return {constraint:s.type??'number',message:expected([s.type])};
    if (s.minimum!==undefined && value<s.minimum)
      return {constraint:'≥ '+s.minimum,message:msg('components.minimum',{limit:s.minimum})};
    if (s.maximum!==undefined && value>s.maximum)
      return {constraint:'≤ '+s.maximum,message:msg('components.maximum',{limit:s.maximum})};
  }
  if (typeof value==='string') {
    if (s.enum && !s.enum.includes(value)) {
      if (!s.enum.length || s.enum.length>12)
        return {constraint:'enum ('+s.enum.length+')',message:msg('components.enumCount',{count:s.enum.length})};
      const values=s.enum.join(' / ');
      return {constraint:values,message:msg('components.enumValues',{values})};
    }
    if (s.minLength && value.length<s.minLength)
      return {constraint:'length ≥ '+s.minLength,message:msg('components.minLength',{count:s.minLength})};
    if (s.maxLength && value.length>s.maxLength)
      return {constraint:'length ≤ '+s.maxLength,message:msg('components.maxLength',{count:s.maxLength})};
    // Reference names are open to other packs and namespaces. Only check unambiguous lexical forms.
    if (s.pattern?.startsWith('^#') && !/^#[0-9a-f]{6}$/i.test(value))
      return {constraint:'#RRGGBB',message:msg('components.expectedFormat',{format:'#RRGGBB'})};
    if (s.pattern?.includes('(minecraft)') && !/^(?!minecraft:).+:.+$/i.test(value))
      return {constraint:'namespace:id',message:msg('components.expectedFormat',{format:'namespace:id'})};
  }
  if (Array.isArray(value)) {
    if (s.minItems && value.length<s.minItems)
      return {constraint:'length ≥ '+s.minItems,message:msg('components.minItems',{count:s.minItems})};
    if (s.maxItems!==undefined && value.length>s.maxItems)
      return {constraint:'length ≤ '+s.maxItems,message:msg('components.maxItems',{count:s.maxItems})};
  }
}
export function invalid(shape:Shape,value:unknown):string|undefined {
  return rejection(shape,value)?.constraint;
}
export function itemProblem(shape:Shape,value:unknown):Message|undefined {
  return rejection(shape,value)?.message;
}
export function itemFindings(data:Record<string,unknown>,ctx:Context):Finding[] {
  const result:Finding[]=[];
  const shapes=itemShapes(ctx);
  function add(path:Path,reason:Message|string,warning=false,code:Finding['code']='component-version') {
    const message=msg('components.summary',{name:path.join('.'),reason});
    result.push({path,message,code,level:warning?'warning':'error'});
  }
  function validate(s:Shape,value:unknown,path:Path) {
    const problem=itemProblem(s,value);
    if (problem) {
      if (path[0]==='minecraft:wearable' && path[1]==='slot' && value==='slot.armor.body' &&
          versionNumber(ctx.version)>=versionNumber('1.21.130') && versionNumber(ctx.format)>=versionNumber('1.21.110'))
        return add(path,msg('components.unverified'),true,'unverified');
      return add(path,problem);
    }
    const node=branch(s,value)!;
    if (node.type==='array' && node.items && Array.isArray(value)) value.forEach((v:unknown,i:number)=>validate(node.items!,v,[...path,i]));
    if (node.type!=='object' || !isObject(value)) return;
    for (const field of node.required??[]) if (!Object.hasOwn(value,field))
      add([...path,field],msg('components.required'));
    if (node.properties?.states && node.properties?.tags && node.properties?.name) {
      const name=typeof value.name==='string' && !!value.name.trim();
      const tags=typeof value.tags==='string' && !!value.tags.trim();
      if (name===tags || tags && value.states && Object.keys(value.states).length)
        add(path,msg('components.blockDescriptor'));
    }
    for (const [field,child] of Object.entries(value)) {
      if (node.propertyNames) {
        const issue=itemProblem(node.propertyNames,field);
        if (issue) add([...path,field],issue);
      }
      const at=[...path,field];
      const feature=componentId('item',String(path[0]))+'.'+at.slice(1).join('.');
      if (ruleFor(feature)) {
        const gate=capability(ctx,feature);
        if (!gate.allowed) {
          result.push({path:at,message:gate.reason!,level:'error',code:'component-version'});
          continue;
        }
      }
      const sub=node.properties && Object.hasOwn(node.properties,field) ? node.properties[field] : node.additionalProperties;
      if (sub) validate(sub,child,at);
      // Unknown fields are intentionally left open. The inspector points back to the original source.
    }
    if (typeof value.min==='number' && typeof value.max==='number' && node.properties?.min && value.min>value.max)
      add([...path,'min'],msg('components.boundOrder'));
  }
  for (const [key,value] of Object.entries(data)) {
    if (!key.startsWith('minecraft:')) continue;
    const decision=capability(ctx,componentId('item',key));
    if (decision.reason) {
      const unknown=decision.status==='unknown';
      const name=key.slice(10), reason=decision.reason;
      const message=itemNames.includes(name) && !dedicated.has(name) && typeof reason.params?.name==='string'
        ? {...reason,params:{...reason.params,name:msg('components.summary',{name:msg(itemLabel(name)),reason:reason.params.name})}}
        : reason;
      result.push({path:[key],message,level:decision.allowed||unknown?'warning':'error',
        code:unknown?'unverified':decision.status==='experimental'?'experiment':'component-version'});
    }
    const schema=shapes.get(key);
    if (!decision.allowed || !schema) continue;
    validate(schema,value,[key]);
    walkItemReferences(key,value,(kind,id,path)=>{
      if (kind!=='stack' || id.includes(':') && !id.startsWith('minecraft:')) return;
      const res=vanillaDecision(ctx,id.replace(/:-?\d+$/,''));
      if (res.reason) add([key,...path],res.reason,res.allowed || res.status==='unknown',
        res.status==='experimental'?'experiment':res.status==='unknown'?'unverified':'vanilla');
    });
  }
  const wearable=record(data['minecraft:wearable']);
  if (wearable && Object.hasOwn(wearable,'dispensable'))
    add(['minecraft:wearable','dispensable'],msg('components.unverified'),true,'unverified');
  if ((finite(scalarValue(data['minecraft:damage']))??0)>127 && versionNumber(ctx.format)<versionNumber('1.26.0'))
    add(['minecraft:damage'],msg('components.damageRange'),true,'unverified');
  if (wearable?.slot==='slot.weapon.offhand' && scalarValue(data['minecraft:allow_off_hand'])===false &&
      versionNumber(ctx.version)>=versionNumber('1.21.20')) add(['minecraft:wearable','slot'],msg('components.offhandConflict'));
  if (String(wearable?.slot).startsWith('slot.armor.') && (finite(scalarValue(data['minecraft:max_stack_size']))??0)>1)
    add(['minecraft:max_stack_size'],msg('components.armorStack'),true);
  for (const name of ['food','shooter','throwable']) if (data['minecraft:'+name] && !data['minecraft:use_modifiers'])
    add(['minecraft:'+name],msg('components.needsUse'),true);
  return result;
}
