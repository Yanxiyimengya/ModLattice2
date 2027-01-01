import { validateTerrain } from '../native/dimension';
import type { ProjectEdit,ProjectSnapshot,ResourceRecord } from '../../../kernel';
import { provisionTargets } from './targetProfiles';
import { applies, isPortable, platformKind, links, loaders, scopes, tabs, validModId,
  type PlatformChange, type PlatformEntry } from '../../../application/itemTargets';
import { failure } from '../../../i18n';
import { rows,renderer } from './codec';
import { documentJson } from '../bedrock';
import { textOf } from '../schema';
import { validatePortableFields } from './portableFields';
import { inheritedBlocks } from './portable';

export function platformEntries(snapshot:ProjectSnapshot):PlatformEntry[]{
  const result:PlatformEntry[]=[];
  const index=rows(snapshot),inherited=inheritedBlocks(index.records);
  for(const {record:r,path} of index.files.values()){
    if(!isPortable(r.kind))continue;
    const mask=inherited.get(r.id);
    const selected=mask?(mask.size===loaders.length?undefined:[...mask]):
      r.properties.scope==='common'?undefined:r.properties.loaders;
    const bindings:PlatformEntry['links']={};
    for(const key of links){
      const edge=r.references.find(e=>e.role==='java/'+key);
      if(edge)bindings[key]=edge.target;
    }
    result.push({id:r.id,path,kind:platformKind(r.kind),key:r.key,food:r.kind==='item'&&typeof r.properties.nutrition==='number',scope:mask?'common':scopes.find(s=>s===r.properties.scope)??'bedrock',
      loaders:Array.isArray(selected)?loaders.filter(l=>selected.includes(l)):undefined,
      ...(typeof r.properties.motionConfig==='string'?{motionConfig:r.properties.motionConfig}:{}),
      tab:tabs.find(t=>t===r.properties.javaTab),links:bindings});
  }
  return result;
}

// Only touch neutral fields. The projection codec preserves references it does
// not own, including java/* links, through native saves and path changes.
export function scopeEdits(base:ProjectSnapshot,{revision,ids,setting}:PlatformChange){
  if(revision!==base.revision)throw failure('errors.conflict');
  const {scope,loaders:mask,tab}=setting;
  const index=rows(base),render=renderer(base,index),chosen=new Set(ids);
  if(!ids.length||chosen.size!==ids.length||!scopes.includes(scope)||tab&&!tabs.includes(tab)||
    mask&&(scope!=='java'||!mask.length||mask.length!==new Set(mask).size||mask.some(l=>!loaders.includes(l))))
    throw failure('errors.relative');
  const edits:ProjectEdit[]=[],affected:string[]=[];
  if(scope!=='bedrock'){
    if(!validModId(base.manifest.namespace))throw failure('studio.sharedNamespace');
    edits.push(...provisionTargets(base));
  }
  const selected=new Set(ids);
  const targets=['bedrock',...loaders] as const;
  const nextTargets=targets.filter(t=>scope==='common'||(t==='bedrock'?scope==='bedrock':scope==='java'&&(!mask||mask.includes(t))));
  const moving=(r:ResourceRecord)=>targets.some(t=>applies(r,t)!==nextTargets.includes(t));
  const follows=(r:ResourceRecord,item:ResourceRecord)=>r.properties.followItemScope!==false&&moving(item)&&
    targets.every(t=>applies(r,t)===applies(item,t));
  // Recipes are independently authored. Only an unshared generated icon follows its item.
  const usedByOthers=new Set<string>();
  for(const r of index.records.values()){
    if(!selected.has(r.id)&&r.kind!=='appearance')for(const e of r.references)usedByOthers.add(e.target);
  }
  for(const id of selected){
    const item=index.records.get(id);
    if(item?.kind!=='item'||!moving(item))continue;
    const key=item.references.find(e=>e.role==='icon')?.target;
    const icon=key&&index.records.get(key);
    if(icon&&icon.kind==='texture'&&icon.properties.followItemScope===true&&
      !usedByOthers.has(icon.id)&&follows(icon,item))chosen.add(icon.id);
  }
  for(const id of chosen){
    const row=index.owners.get(id);
    if(!row||row.record.id!==id||!isPortable(row.record.kind))throw failure('errors.relative');
    const value=structuredClone(row.record),p=value.properties;
    if(selected.has(id)&&moving(value)&&p.followItemScope===true)p.followItemScope=false;
    if(scope!=='bedrock'&&(value.kind==='block'||value.kind==='item'))
      validatePortableFields(value.kind,documentJson(row.path,textOf(render(row))),value.key??row.path);
    if(value.kind==='dimension')validateTerrain(documentJson(row.path,textOf(render(row))),scope);
    p.scope=scope;
    if(scope==='java'){
      if(mask&&mask.length<loaders.length)p.loaders=loaders.filter(l=>mask.includes(l));
      else delete p.loaders;
    }
    if(selected.has(id)){
      if(tab&&['item','block'].includes(value.kind)){
        if(tab==='auto')delete p.javaTab;
        else p.javaTab=tab;
      }
      for(const [key,target] of Object.entries(setting.links??{})){
        const allowed:Record<string,string[]>={item:['texture'],block:['texture','loot'],entity:['texture','model','animation','loot'],
          dimension:['biome'],particle:['texture']};
        if(!allowed[value.kind]?.includes(key)||target&&platformKind(index.owners.get(target)?.record.kind??'')!==key)
          throw failure('errors.relative');
        const role='java/'+key;
        value.references=value.references.filter(r=>r.role!==role);
        if(target)value.references.push({role,target});
      }
    }
    affected.push(row.path);
    edits.push({path:(base.assets.has(id)?'assets/':'content/')+id+'.json',value});
  }
  return {edits,affected};
}
