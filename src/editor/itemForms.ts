import type {Scope} from '../../electron/application/itemTargets';
import {componentKeys} from '../../electron/platforms/bedrock/componentContract';
import {isObject,read} from '../../electron/serialization/values';
import type { PropertyField } from 'lattice-ui';
import { branch, seed, type Shape } from '../../electron/platforms/bedrock/items/catalog';
import { itemReference, type ItemRef, type Path } from '../../electron/platforms/bedrock/items/references';
import { invalid, itemProblem } from '../../electron/platforms/bedrock/items/diagnostics';
import { dictionaries } from '../../electron/i18n/resources';
import { display, t, type SimpleKey } from '../../electron/i18n';
import type { Rule } from '../../electron/platforms/bedrock/components';

declare module 'lattice-ui' {
  interface PropertyExtensions {
    'item.control': { value:string; commands: ('add'|'source')[] };
    'item.reference': { value:string|null; refKind:ItemRef; removable:boolean };
  }
}
type Label = Extract<SimpleKey,`components.${string}`>;
const labels:Record<string,Label>={
  max_durability:'components.maxDurability', max_stack_size:'components.maxStack',
  'cooldown.category':'components.cooldownCategory','cooldown.duration':'components.cooldownDuration',
  'cooldown.type':'components.cooldownType','enchantable.value':'components.enchantment',
  'fuel.duration':'components.duration', speed:'components.speedValue',
  damage:'components.bonusDamage', hand_equipped:'components.holdTool', glint:'components.enableGlint',
  rarity:'components.nameColor',allow_off_hand:'components.allowOffHand',
};
function label(name:string,path:Path) {
  const leaf=String(path.at(-1) ?? name);
  if (path.at(-2)==='states') return leaf;
  const id=labels[name+'.'+leaf] ?? labels[leaf] ?? ('components.'+leaf as Label);
  return Object.hasOwn(dictionaries['zh-CN'],id) ? t(id) : leaf;
}
const typeLabels = {integer:'components.useInteger',object:'components.useObject',boolean:'components.useBoolean',number:'components.useNumber',string:'components.useString'} as const;
const slots:Record<string,Label>={
  'slot.armor.head':'components.helmet','slot.armor.chest':'components.chestplate',
  'slot.armor.legs':'components.leggings','slot.armor.feet':'components.boots',
  'slot.weapon.offhand':'components.offHand',armor_head:'components.helmet',armor_torso:'components.chestplate',
  armor_legs:'components.leggings',armor_feet:'components.boots',
  if_first:'components.if_first',always:'components.alwaysStart',
  common:'components.common',uncommon:'components.uncommon',rare:'components.rareValue',epic:'components.epic',
};
export type Edit={keys:Path;value:unknown};
type Row = { path:Path; shape:Shape; value:unknown; add?:()=>Edit; remove?:()=>Edit; begin?:boolean; variant?:boolean; newKey?:Shape };
export type ItemField = PropertyField & { removal?:'unset'|'remove'|'cancel'; confirm?:boolean };
type CustomEditor=(id:string,label:string,value:unknown)=>PropertyField|undefined;
// Specialized cells can opt out per native variant. Other fields still come from the schema.
export const itemEditors = new Map<string,CustomEditor>([
  ['minecraft:dyeable.default_color',(id,label,value)=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value)
    ? {kind:'color',id,label,value,alpha:false} : undefined],
]);

export function itemForm(rule:Rule,schema:Shape,component:unknown,blocked:boolean,pending?:string,platform:Scope='bedrock') {
  const keysForTarget=componentKeys('item',rule.key,platform);
  if(platform!=='bedrock'&&rule.key==='minecraft:use_animation')schema={type:'string',enum:['eat']};
  const fields:ItemField[]=[], rows=new Map<string,Row>(), reset:Edit[]=[], optional:string[]=[];
  const name=rule.key.slice(10);
  const edit=(path:Path,value:unknown)=>({keys:['minecraft:item','components',rule.key,...path],value});
  function visit(shape:Shape,value:unknown,path:Path,required:boolean) {
    const id=path.map(k=>String(k).replaceAll('%','%25').replaceAll('.','%2E').replaceAll(':','%3A')).join('.') || 'value';
    const last=path.at(-1);
    const title=typeof last==='number' ? (itemReference(rule.key,path)==='stack'?t('components.item')+' ':'#')+(last+1) : label(name,path.length===1 && last==='value' && schema.anyOf ? [] : path);
    const row:Row={path,shape,value};
    const control=(suffix:string,text:string,commands:('add'|'source')[])=>{
      const field=id+suffix;
      if (!suffix) rows.set(field,row);
      fields.push({kind:'item.control',id:field,label:title,value:text,commands});
    };
    const def=shape.default!==undefined?shape.default:branch(shape,value)?.default;
    const hasDefault=def!==undefined && !invalid(shape,def);
    const textBranch=branch(shape,'');
    const ref=textBranch?.['x-reference'] ?? itemReference(rule.key,path);
    if (value===undefined) {
      // A picker or an empty input is a view state. It must not insert a sample
      // identifier (or commit a placeholder) before the user supplies a value.
      const scalar=!!textBranch || shape.type==='number' || shape.type==='integer' || shape.type==='boolean';
      const draft=!required && (!!textBranch && !!ref || !hasDefault && scalar);
      if (!draft || pending!==id) {
        if (draft) row.begin=true;
        else row.add=()=>edit(path,hasDefault?structuredClone(def):seed(rule.key,shape,path));
        const info=required?t('components.required'):hasDefault && (def===null || typeof def!=='object')
          ? t('components.unsetDefault',{value:JSON.stringify(def)}) : t('components.missing');
        control('',info,['add']);
        return;
      }
      value=textBranch?'':shape.type==='boolean'?false:Math.max(0,shape.minimum??0);
    } else if (!required && !blocked) {
      row.remove=()=>edit(path,undefined);
      if (typeof last!=='number') optional.push(id);
    }
    const node=branch(shape,value);
    if (!node) return control('',value===null?'null':t('components.inSource'),['source']);
    rows.set(id,row);
    const special=itemEditors.get([rule.key,...path].join('.'))?.(id,title,value);
    if (special) { fields.push(special); return; }
    if (node.type==='array' && Array.isArray(value)) {
      const commands:'add'[]=[];
      if (node.items && value.length<(node.maxItems??Infinity)) {
        commands.push('add');
        row.add=()=>edit([...path,value.length],seed(rule.key,node.items!,[...path,value.length]));
      }
      control('',t('components.entries',{count:value.length}),commands);
      if (node.items) value.slice(0,128).forEach((v:unknown,i:number)=>visit(node.items!,v,[...path,i],value.length<=(node.minItems??0)));
      if (value.length>128) control(':more',t('components.inSource'),['source']);
      return;
    }
    if (node.type==='object' && isObject(value)) {
      const props=node.properties??{};
      if (!node.properties && !node.additionalProperties) return control('',t('components.inSource'),['source']);
      if (path.length) {
        const summary=typeof value.min==='number' && typeof value.max==='number' ? value.min+' – '+value.max :
          [value.name,value.block,value.item,read(value,'items',0)].find((v):v is string=>typeof v==='string' && !!v);
        control('',summary || t('components.native'),[]);
      }
      const keys=Object.keys(props).sort((a,b)=>Number(node.required?.includes(b)??false)-Number(node.required?.includes(a)??false)
        || (a==='min' && b==='max' ? -1 : a==='max' && b==='min' ? 1 : 0));
      for (const key of keys) {
        if(!path.length&&keysForTarget&&!keysForTarget.includes(key)){
          if(value[key]!==undefined&&!(name==='use_modifiers'&&key==='movement_modifier'&&value[key]===0.35)){
            const at=[key];
            rows.set(key,{path:at,shape:props[key],value:value[key],remove:()=>edit(at,undefined)});
            fields.push({kind:'item.control',id:key,label:label(name,at),value:t('components.extra'),commands:['source']});
          }
          continue;
        }
        visit(props[key],value[key],[...path,key],!!node.required?.includes(key)||name==='use_modifiers'&&platform!=='bedrock');
      }
      for (const key of Object.keys(value)) if (!Object.hasOwn(props,key)) {
        if (node.additionalProperties && safeKey(key))
          visit(node.additionalProperties,value[key],[...path,key],false);
        else fields.push({kind:'item.control',id:'source:'+JSON.stringify([...path,key]),label:key,value:t('components.extra'),commands:['source']});
      }
      if (node.additionalProperties) {
        rows.set(id+':key',{path,shape,value,newKey:node.additionalProperties});
        fields.push({kind:'text',id:id+':key',label:t('components.stateName'),value:''});
      }
      return;
    }
    const alts=shape.anyOf?.filter(v=>v.type==='string' || v.type==='number' || v.type==='boolean' || v.type==='integer' ||
      v.type==='object' && v.properties?.name && itemReference(rule.key,path)==='block' && typeof last!=='number');
    if (alts && alts.length>1) {
      rows.set(id+':type',{path,shape,value,variant:true});
      fields.push({kind:'enum',id:id+':type',label:t('components.representation'),value:node.type!,
        options:alts.map(s=>({value:s.type!,label:t(typeLabels[s.type as keyof typeof typeLabels])}))});
    }
    const base={id,label:title};
    if (ref && typeof value==='string') fields.push({...base,kind:'item.reference',value:row.value===undefined?null:value,
      refKind:ref,removable:!!row.remove || row.value===undefined});
    else if (typeof value==='boolean' && node.type==='boolean') fields.push({...base,kind:'boolean',value});
    else if (typeof value==='number' && (node.type==='integer'||node.type==='number')) {
      const decimal=node.type==='number';
      fields.push({...base,kind:'number',value,min:node.minimum??-Number.MAX_SAFE_INTEGER,
        max:node.maximum??Number.MAX_SAFE_INTEGER,step:decimal?0.01:1,modifiers:decimal,precision:decimal?Math.min(8,Math.max(2,String(value).split('.')[1]?.length??0)):0});
    } else if (typeof value!=='string') return control('',t('components.inSource'),['source']);
    else if (node.enum || node.examples && last==='slot') {
      const list=node.enum ?? node.examples!;
      const choices=list.includes(value) || name==='use_animation'&&platform!=='bedrock' ? list : [value,...list];
      fields.push({...base,kind:'enum',value,options:choices.map(v=>({value:v,label:row.value===undefined && v===''
        ?t('components.missing'):Object.hasOwn(slots,v)?t(slots[v]):v}))});
    } else fields.push({...base,kind:'text',value});
    // A component starter is not a default. Do not replace aggregates, insert
    // absent keys, or manufacture empty references during a group reset.
    if (!blocked && row.value!==undefined && hasDefault && typeof def===typeof value && def!==value &&
        !path.some(k=>typeof k==='number') && !(ref && def==='') && !invalid(node,def))
      reset.push(edit(path,def));
  }
  visit(schema,component,[],true);
  for (const field of fields) {
    const row=rows.get(field.id);
    if (blocked) field.disabled=true;
    else if (row?.remove)
      field.removal=typeof row.path.at(-1)==='number'?'remove':'unset';
    else if (row && row.value===undefined && field.id===pending && field.kind!=='item.control') {
      field.removal='cancel';
      field.confirm=field.kind!=='item.reference' && !invalid(row.shape,field.value);
    }
  }
  function safeKey(name:string) {
    return !!name.trim() && !['__proto__','prototype','constructor'].includes(name);
  }
  function validate(id:string,value:unknown) {
    const row=rows.get(id);
    if (row?.newKey) {
      if (typeof value!=='string' || !safeKey(value) || Object.hasOwn(row.value as object,value.trim())) return t('components.invalidKey');
      const problem=row.shape.propertyNames && itemProblem(row.shape.propertyNames,value.trim());
      return problem && display(problem);
    }
    const problem=row && !row.variant ? itemProblem(row.shape,value) : undefined;
    return problem && display(problem);
  }
  function changes(id:string,value:unknown):Edit[] {
    const row=rows.get(id);
    if (!row || blocked || value===undefined || validate(id,value)) return [];
    if (row.newKey && typeof value==='string') {
      const path=[...row.path,value.trim()];
      return [edit(path,seed(rule.key,row.newKey,path))];
    }
    if (!row.variant) return [edit(row.path,value)];
    if (!row.shape.anyOf?.some(s=>s.type===value) || !['string','boolean','number','integer','object'].includes(String(value))) return [];
    const next=value==='object'?{name:row.value}:value==='string'?String(row.value):value==='number'?1:value==='integer'?0:true;
    return [edit(row.path,undefined),edit(row.path,next)];
  }
  return {fields,rows,optional,reset,changes,validate};
}
