import {join} from 'node:path';
import type {Change} from '../../../../changes';
import {validatePortableFields} from '../../workspace/portableFields';
import {particleTextureIssue} from '../../workspace/families';
import {rigShape} from '../../workspace/rig';
import {arrayCatalog} from '../../native/registry';
import {read} from '../../../../serialization/values';
import {documentComments,maskComments,documentJson,type Entry,resourceDecision} from '../../bedrock';
import {classify,indexJson} from '../../catalog';
import {inspectNative} from '../../compatibility/inspect';
import {targetContext} from '../../compatibility/target';
import {validateDocument} from '../../compatibility/write';
import {functionIssues} from '../../native/commands';
import {subpackLocation} from '../../native/subpacks';
import {scan as scanReferences} from '../../references/scan';
import {biomeId} from '../../native/links';
import {EditorError} from '../../../../i18n';
import {validId} from '../../bedrock';
import {blockKey,stateValues} from '../../blocks/state';
import {validateSave} from '../../loot/validate';
import {check,clean,record,parse,object,type Dict} from '../../../../agent/core/data';
import {geometryIdentifier} from '../../native/geometry';
import {problem,type View} from './batch';
import {checkScript} from './scripts';
import {embedded} from './molang';
import {checkedText} from '../../../../agent/local/text';

function definitions(e:Entry) {
  if (e.kind==='biome' || e.kind==='clientBiome') return (e.nativeIds??[]).map(biomeId);
  return e.nativeIds ?? e.geometry ?? e.animations ?? e.controllers ?? e.renderIds ??
    (e.entityPart ? [e.entityPart.id] : e.attachableId?[e.attachableId]:e.id ? [e.id] : []);
}

// Use the exporter's state parser before issuing a write preview. A valid
// integer range and an enum have different wire representations.
export function blockStateIssues(value:unknown):Dict[]{
  const states=read(value,blockKey,'description','states');
  if(states===undefined)return [];
  const base='/minecraft:block/description/states';
  const issue=(pointer:string,message:string)=>({level:'error',code:'block-state',pointer,message});
  if(!object(states))return [issue(base,'Expected a state map, e.g. {"example:level":[0,1,2]}.')];
  const issues:Dict[]=[];
  for(const [key,raw] of Object.entries(states)){
    if(!validId(key)){issues.push(issue(base,'Use a namespaced state key, e.g. example:level.'));continue;}
    if(stateValues(raw).length)continue;
    const wrapped=object(raw)&&Array.isArray(raw.values);
    const message=wrapped?'Remove the values wrapper. Assign the array directly to this key, e.g. [0,10,20].':
      'Use 1-16 distinct booleans, int32s or nonempty strings of one type, or {"values":{"min":0,"max":3}} for a consecutive integer range.';
    issues.push(issue(base+'/'+key.replaceAll('~','~0').replaceAll('/','~1'),message));
  }
  return issues;
}

// Domain validation shared by the create and document tools, before approval.
// Editor-owned revalidation and reference guards also run in the writer FIFO.
export async function validateSource(v:View,path:string,text:string,save:boolean,expected?:string,creationScope?:string,changes:Change[]=[]):Promise<Dict> {
  const {catalog,project}=v;
  check(targetContext(project).known,'unsupported');
  const source=checkedText(text);
  check(source.trim(),'invalid_resource');
  if (path.endsWith('.mcfunction')) {
    const findings=functionIssues(source,project,catalog.behaviorEngine).filter(i=>i.severity<=2);
    const errors=findings.filter(i=>i.severity===1).length;
    return {kind:'function',verified:!errors,diagnostics:{errors,warnings:findings.length-errors,
      issues:findings.slice(0,6).map(i=>({level:i.severity===1?'error':'warning',line:i.startLine,column:i.startColumn,
        code:i.code ?? 'command',message:clean(i.message).slice(0,220)}))}};
  }
  const layer=subpackLocation(path,catalog.roots);
  const kind=layer?classify(layer.relative,{rp:''}):classify(path,catalog.roots);
  check(kind && resourceDecision(project,kind).allowed,'unsupported');
  if (kind==='script') return {kind,...await checkScript(v,path,text,save)};
  if (kind==='structure') {
    const projection=documentJson(path,source);
    const entry:Entry={path,kind,label:path};
    indexJson(entry,projection,path.slice(catalog.roots.bp!.length));
    check(!expected || entry.id===expected,'bad_args');
    validateDocument(kind,projection,project,undefined,catalog.behaviorEngine,path);
    const issues=inspectNative(kind,projection,project,catalog.behaviorEngine,path);
    return {kind,identifier:entry.id!,verified:true,encoding:'little-endian NBT',...entry.structure,
      diagnostics:{errors:0,warnings:issues.length}};
  }
  const body=documentComments(path)?maskComments(source):source;
  const value=arrayCatalog(kind)?parse(body,524288):record(body,524288);
  check(value !== null && typeof value==='object','invalid_resource');
  const scan=embedded(catalog,path,source,project.version);
  if (!scan.verified) return {kind,path,...scan};
  const entry:Entry={path,kind,label:path};
  try {
    if (body!==source) documentJson(path,source);
    indexJson(entry,value,layer?.relative);
    const names=definitions(entry);
    const old=catalog.objects.find(e=>e.path===path);
    if (expected) check(names.length===1 && names[0]===(kind==='biome'||kind==='clientBiome'?biomeId(expected):expected),'bad_args');
    if (layer) {
      const scoped=scanReferences(path,catalog.roots,source,value).variant?.facts;
      check(scoped && !scoped.issue,'invalid_resource');
      if (old && !old.issue) check(old.subpack?.ids?.every(id=>scoped.definitions.some(d=>d.id===id))??true,'unsupported');
    } else if (old && !old.issue) check(definitions(old).every(k=>names.includes(k)),'unsupported');
    if (kind==='model') check(names.length>0 && names.every(geometryIdentifier),'invalid_resource');
    if (kind==='appearance' && !layer?.relative.startsWith('textures/')) {
      if (path.includes('attachables/')) {
        const root=read(value,'minecraft:attachable','description');
        check(typeof read(root,'identifier')==='string' && read(root,'geometry') && read(root,'textures'),'invalid_resource');
      } else if (path.includes('render_controllers/')) check(entry.renderIds?.length,'invalid_resource');
      else check(entry.entityPart,'invalid_resource');
    }
    if (!layer) check(!catalog.objects.some(e=>!e.subpack && e.kind===kind && e.path!==path &&
      (kind!=='appearance' || e.entityPart?.kind===entry.entityPart?.kind) &&
      definitions(e).some(k=>names.includes(k))),'conflict');
    const platform=catalog.platforms?.find(p=>p.path===path);
    const scope=creationScope??platform?.scope;
    if(kind==='block'&&scope!=='java'){
      const issues=blockStateIssues(value);
      if(issues.length)return {kind,verified:false,diagnostics:{errors:issues.length,warnings:0,issues:issues.slice(0,6)}};
    }
    validateDocument(kind,value,project,undefined,catalog.behaviorEngine,layer?.relative??path,catalog.objects);
    if(scope&&scope!=='bedrock'){
      const issue=(message:string)=>({kind,verified:false,diagnostics:{errors:1,warnings:0,
        issues:[{code:'java-'+kind,level:'error',message:clean(message).slice(0,260)}]}});
      if(kind==='block')validatePortableFields(kind,value,entry.id??path);
      if(kind==='model'&&!Array.isArray(value)){
        try{rigShape(value,field=>{throw new Error(field);});}
        catch(e){if(e instanceof Error)return issue(e.message);throw e;}
      }
      if(kind==='particle'&&!platform?.links?.texture){
        const image=catalog.roots.rp+String(entry.particleTexture??'').replace(/\.png$/i,'')+'.png';
        const generated=changes.some(c=>c.data&&c.file===join(project.path,image));
        // Match families.requireRow: a generated sprite with no explicit scope
        // follows the particle. An explicitly Bedrock-only asset still cannot.
        const linked=catalog.objects.some(e=>e.kind==='texture'&&e.path===image)&&
          (catalog.unscopedTextures?.has(image)||catalog.platforms?.find(p=>p.path===image)?.scope!=='bedrock');
        if(!generated&&!linked)return issue(particleTextureIssue);
      }
    }
    if (kind==='loot') await validateSave(project,path,text);
    const warnings=inspectNative(kind,value,project,catalog.behaviorEngine,layer?.relative??path,catalog.objects).filter(i=>i.level==='warning');
    return {kind,...(layer?{subpack:layer.folder,base:layer.base}:{}),identifier:entry.id ?? entry.entityPart?.id ?? null,format:entry.format ?? null,
      verified:true,diagnostics:{errors:0,warnings:warnings.length+scan.diagnostics.warnings,issues:scan.diagnostics.issues},
      ...(scan.expressions?{expressions:scan.expressions,symbols:scan.symbols}:{})};
  } catch (error) {
    if (!(error instanceof EditorError)) throw error;
    return {kind,verified:false,issue:problem(error)};
  }
}
