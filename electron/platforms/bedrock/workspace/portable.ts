import type { ProjectSnapshot, ResourceRecord } from '../../../kernel';
import vanillaItems from '../../java/vanilla-items-1.21.4.json';
import { applies, itemCapabilities, loaders, validModId, type Loader, type PortableContent,
  type PortableFood, type PortableItem, type PortableRecipe } from '../../../application/itemTargets';
import { failure } from '../../../i18n';
import { documentJson } from '../bedrock';
import { checkPng, isObject, textOf } from '../schema';
import { rows, renderer } from './codec';
import { sprite } from '../items/sprite';
import { portableItemIssue } from './portableFields';
import { category, families } from './families';

function invalid(record:ResourceRecord,field:string):never {
  throw failure('studio.sharedInvalid',{id:record.key??record.name,field});
}
function range(record:ResourceRecord,field:string,value:unknown,min:number,max:number,integer=true) {
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||
    (integer&&!Number.isInteger(value)))invalid(record,field);
  return value;
}

// Pre-scope blocks have no explicit platform decision. Follow only actual
// crafting references, by UUID, without mutating the project on open/build.
export function inheritedBlocks(records:ReadonlyMap<string,ResourceRecord>) {
  const result=new Map<string,Set<Loader>>();
  for(const recipe of records.values()){
    if(recipe.kind!=='recipe')continue;
    const targets=loaders.filter(l=>applies(recipe,l));
    if(!targets.length)continue;
    for(const {role,target} of recipe.references){
      if(!/^stack\/minecraft:recipe_shape(?:d|less)\/(?:result|ingredients\/\d+|key\/.+)\/item$/.test(role))continue;
      const block=records.get(target);
      if(block?.kind!=='block'||block.properties.scope!==undefined)continue;
      const mask=result.get(target)??new Set<Loader>();
      for(const loader of targets)mask.add(loader);
      result.set(target,mask);
    }
  }
  return result;
}

// Only the native adapter reads lexical slots. Downstream targets receive
// resolved UUIDs, canonical values and bytes, never a path in a mounted pack.
export function portableContent(snapshot:ProjectSnapshot,loader:Loader):PortableContent {
  const {namespace}=snapshot.manifest;
  if(!validModId(namespace))throw failure('studio.sharedNamespace');
  const index=rows(snapshot),render=renderer(snapshot,index);
  const inherited=inheritedBlocks(index.records);
  const resources=[...index.records.values()].filter(r=>applies(r,loader)||inherited.get(r.id)?.has(loader))
    .sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const items:PortableItem[]=[],recipes:PortableRecipe[]=[];
  const keys=new Set<string>(),byKey=new Map<string,PortableItem>();
  const translations=new Map(index.localization.rows.flatMap(row=>row.bindings.flatMap(b=>
    b.field==='displayName'?[[b.resource,row.id] as const]:[])));
  function name(record:ResourceRecord) {
    const key=record.key;
    if(!key?.startsWith(namespace+':')||!/^[a-z0-9_][a-z0-9_.-]*$/.test(key.slice(namespace.length+1))||
      keys.has(record.kind+'/'+key))invalid(record,'identifier');
    keys.add(record.kind+'/'+key);
    return key.slice(namespace.length+1);
  }
  function source(record:ResourceRecord,root:string) {
    const row=index.owners.get(record.id);
    if(!row||row.file.codec!=='json')invalid(record,root);
    const data:unknown=documentJson(row.path,textOf(render(row)))[root];
    if(!isObject(data))invalid(record,root);
    return data;
  }
  for(const record of resources) {
    if(record.kind!=='item')continue;
    const properties=record.properties;
    const body=source(record,'minecraft:item'),component=body.components;
    if(!isObject(component))invalid(record,'components');
    const issue=portableItemIssue(component);
    if(issue)invalid(record,issue);
    let stack=range(record,'maxStackSize',properties.maxStackSize??64,1,64);
    // Overlay only the fields owned by this contract. Leave other plugins' keys untouched.
    for(const platform of ['java','java-'+loader]) {
      const extension=snapshot.extensions.get('extensions/'+platform+'/'+record.id+'.json')?.itemV1;
      if(extension===undefined)continue;
      if(!isObject(extension)||Object.keys(extension).some(k=>!itemCapabilities.item.overrides.some(field=>field===k)))
        invalid(record,platform+'.itemV1');
      if(extension.maxStackSize!==undefined)
        stack=range(record,platform+'.maxStackSize',extension.maxStackSize,1,64);
    }
    const icon=record.references.find(r=>r.role==='java/texture')??record.references.find(r=>r.role==='icon');
    const row=icon && index.owners.get(icon.target);
    if(!row&&(icon||component['minecraft:icon']!==undefined))invalid(record,'icon');
    if(row&&(row.record.kind!=='texture'||!row.file.path.endsWith('.png')||
      (row.record.properties.scope!==undefined&&!applies(row.record,loader))))invalid(record,'icon');
    // Native plain items may have no icon yet. Reuse the editor's default
    // sprite in the Java projection only. A broken explicit binding still fails.
    const png=row?render(row):sprite(record.key??record.id);
    const dimensions=checkPng(png,row?.path??record.name);
    if(dimensions.width!==dimensions.height)invalid(record,'icon (1:1 PNG)');
    const labels:Record<string,string>={};
    const rowId=translations.get(record.id);
    for(const language of index.localization.languages) {
      const text=rowId && language.values[rowId];
      if(text)labels[language.locale.toLowerCase().replace('-','_')]=text;
    }
    const literal=properties.displayName;
    if(!Object.keys(labels).length && typeof literal==='string' && !/^item\..+\.name$/.test(literal))labels.en_us=literal;
    if(!Object.keys(labels).length)invalid(record,'displayName');
    labels.en_us??=Object.values(labels)[0];
    const raw=component['minecraft:food'];
    let food:PortableFood|undefined;
    if(raw!==undefined) {
      if(!isObject(raw))invalid(record,'food');
      if(raw.effects||raw.using_converts_to)invalid(record,'food.effects / using_converts_to');
      const modifiers=component['minecraft:use_modifiers'];
      if(!isObject(modifiers)||component['minecraft:use_animation']!=='eat')invalid(record,'use_modifiers / eat');
      if(raw.can_always_eat!==undefined&&typeof raw.can_always_eat!=='boolean')invalid(record,'can_always_eat');
      food={nutrition:range(record,'nutrition',properties.nutrition,0,20),
        saturation:range(record,'saturation_modifier',properties.saturationModifier,0,10,false),
        seconds:range(record,'use_duration',modifiers.use_duration,0.05,60,false),always:raw.can_always_eat===true};
    }
    const item={id:record.id,name:name(record),stack,food,labels,png,tab:category(record,body,!!food)};
    items.push(item);
    byKey.set(record.key!,item);
  }
  // The 1.21.4 vanilla item registry, excluding air. Project IDs are still
  // resolved against this loader's actual resource set.
  const allowed=new Set(vanillaItems.map(id=>'minecraft:'+id));
  for(const row of resources)if(row.kind==='block'&&row.key)allowed.add(row.key);
  const extra=families(namespace,index,render,resources,byKey,loader,allowed);
  for(const block of resources){
    if(block.kind!=='block'||!block.key)continue;
    const translation=translations.get(block.id),key='block.'+block.key.replace(':','.');
    const names:Record<string,string>={};
    for(const language of index.localization.languages){
      const value=translation&&language.values[translation];
      if(value)names[language.locale.toLowerCase().replace('-','_')]=value;
    }
    const raw=source(block,'minecraft:block').components;
    const display=isObject(raw)?raw['minecraft:display_name']:undefined;
    const literal=isObject(display)?display.value:display;
    if(!Object.keys(names).length&&typeof literal==='string'&&!/^tile\..+\.name$/.test(literal))names.en_us=literal;
    for(const [locale,value] of Object.entries(names)){
      ((extra.translations??={})[locale]??={})[key]=value;
    }
    extra.labels[key]=names.en_us??Object.values(names)[0]??extra.labels[key];
  }
  const used=new Map<string,string>();
  for(const record of resources) {
    if(record.kind!=='recipe')continue;
    const row=index.owners.get(record.id);
    const id=record.key??record.name;
    const doc=row&&documentJson(row.path,textOf(render(row)));
    const shaped=!!doc?.['minecraft:recipe_shaped'];
    if(!shaped&&!doc?.['minecraft:recipe_shapeless'])throw failure('studio.recipeType');
    const recipe=source(record,shaped?'minecraft:recipe_shaped':'minecraft:recipe_shapeless');
    if(!Array.isArray(recipe.tags)||recipe.tags.length!==1||recipe.tags[0]!==itemCapabilities.recipe.station)
      throw failure('studio.recipeType');
    // The editor intentionally creates an empty grid. Validate completeness
    // when publishing, never require a recipe to be finished before it opens.
    const slots=shaped?recipe.pattern:recipe.ingredients;
    if(!recipe.result||Array.isArray(slots)&&!slots.length){
      throw failure('studio.recipeDraft',{id});
    }
    const material=(item:string,output=false)=>{
      if(allowed.has(item)||byKey.has(item))return;
      const ref=record.references.map(edge=>index.records.get(edge.target)).find(r=>r?.key===item);
      if(ref&&(ref.kind==='block'||ref.kind==='item')&&!applies(ref,loader))
        throw failure(output?'studio.recipeResultScope':'studio.recipeInputScope',{id,item,loader});
      throw failure('studio.recipeMaterial',{id,item});
    };
    function layout():never { throw failure('studio.recipeLayout',{id}); }
    const input:string[]=[];
    let pattern:string[]|undefined,key:Record<string,string>|undefined;
    if(shaped){
      if(!isObject(recipe.key)||!Array.isArray(recipe.pattern)||!recipe.pattern.length||recipe.pattern.length>3)layout();
      pattern=recipe.pattern.map(line=>typeof line==='string'&&/^[ -~]{1,3}$/.test(line)?line:layout());
      if(pattern.some(line=>line.length!==pattern![0].length)||!pattern.join('').trim())layout();
      key={};
      for(const symbol of new Set(pattern.join('').replaceAll(' ',''))){
        const part=recipe.key[symbol];
        if(!isObject(part)||Object.keys(part).some(k=>k!=='item')||typeof part.item!=='string')layout();
        material(part.item);
        key[symbol]=part.item;
      }
    }else if(!Array.isArray(recipe.ingredients)||!recipe.ingredients.length||recipe.ingredients.length>itemCapabilities.recipe.slots)
      layout();
    else for(const part of recipe.ingredients) {
      if(!isObject(part)||typeof part.item!=='string'||Object.keys(part).some(k=>!['item','count'].includes(k)))layout();
      material(part.item);
      const n=range(record,'ingredients.count',part.count??1,1,9);
      for(let i=0;i<n;i++)input.push(part.item);
    }
    const signature=pattern?JSON.stringify(pattern.map(line=>[...line].map(c=>key![c]??' '))):[...input].sort().join(',');
    if(input.length>9)layout();
    const other=used.get(signature);
    if(other)throw failure('studio.recipeDuplicate',{id,other});
    used.set(signature,id);
    const result=recipe.result;
    if(!isObject(result)||typeof result.item!=='string'||Object.keys(result).some(k=>!['item','count'].includes(k)))layout();
    material(result.item,true);
    const target=byKey.get(result.item);
    if(!allowed.has(result.item)&&(!target || !record.references.some(edge=>edge.target===target.id && edge.role.endsWith('/result/item'))))throw failure('studio.recipeMaterial',{id,item:result.item});
    recipes.push({name:name(record),pattern,key,ingredients:input,result:result.item,
      count:range(record,'result.count',result.count??1,1,target?.stack??64)});
  }
  if(!resources.length)throw failure('studio.sharedNone');
  return {namespace,items,recipes,families:extra};
}
