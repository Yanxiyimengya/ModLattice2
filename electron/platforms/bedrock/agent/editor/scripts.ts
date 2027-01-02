import {scriptPreview} from '../../workspace/declarations';
import ts from 'typescript';
import {compileBundle,type Subscription} from '../../workspace/scriptBundle';
import {scriptCapabilities,scriptMarker,lookupCapability,argumentLimit,javaTypes,coreTypes} from '../../../../application/scriptApi';
import {projectScripts} from '../../workspace/isolation';
import {zh} from '../../../../i18n/agent';
import {posix} from 'node:path';
import {structureReport} from './scriptStructure';
import {scriptIssues,scriptLsp,withProgram,scriptScopes} from './scriptLsp';
import {createContent, patch, strictJson, validStem} from '../../bedrock';
import {inspectNative} from '../../compatibility/inspect';
import {moduleDecision} from '../../compatibility/modules';
import {release, targetContext} from '../../compatibility/target';
import {scriptUUID} from '../../export';
import {projectFile} from '../../../../files';
import {array,read} from '../../../../serialization/values';
import {display} from '../../../../i18n';
import {projectPath} from '../../../../agent/content';
import {bytes,check,clean,digest,object,record,type Dict} from '../../../../agent/node/data';
import type {Tool} from '../../../../agent/core/protocol';
import {effectGuide} from '../../workspace/effects';
import {choice,int,shape,str} from '../../../../agent/core/schema';
import {batchToolsFor,view,type Batch,type Session,type View} from './batch';
import {draftFields,scriptDrafts} from './scriptDrafts';
import {checkJavaProfiles,feedbackFault} from './diagnostics';
import {scriptFile} from './domains';
import {library} from './library';
import { portableExample,intervalExample,blockExample } from '../../workspace/actions';
import { gameVersion,loaders,runtimeVersion } from '../../../../application/itemTargets';
import { platformSummary } from './platform';
import {checkedText,diff} from '../../../../agent/local/text';

const server='@minecraft/server', ui='@minecraft/server-ui', extension='@modlattice/java', core='@modlattice/core';
const output=(p:string)=>p.replace(/\.ts$/,'.js');
const tags=zh['agent.scriptTags'].split(' ');
const versions={apiVersion:str(32,'@minecraft/server pin.'),
  uiVersion:str(32,'@minecraft/server-ui pin.')};
const create={id:str(96,'Lowercase script stem without extension, e.g. main.'),
  name:str(120,'Optional display label for review and receipt only. The script path uses id.'),
  language:choice('js','ts'),source:str(524288,'Full JS/TS. Use .js imports.')};
const entry=str(220,'Script resourceId, virtual path or emitted .js path.');

export async function loadScripts(v:View, replacement?:{path:string;text:string},diskOnly=false) {
  const bp=v.catalog.roots.bp;
  check(bp!==undefined && targetContext(v.project).known,'unsupported');
  const reads=new Map<string,string>();
  let remaining=4*1024*1024,dirty=false;
  const read=async(path:string)=>{
    check(projectPath(path),'denied');
    const file=await v.files.source(path,v.ctx,!diskOnly && !replacement);
    if (diskOnly) check(!file.dirty,'conflict');
    dirty ||= !!file.dirty;
    reads.set(path,file.disk.hash);
    const raw=path===replacement?.path ? replacement.text : file.raw;
    check((remaining-=bytes(raw))>=0,'too_large');
    return raw;
  };
  const manifestPath=bp+'manifest.json';
  const sources=new Map<string,string>(), emitted=new Map<string,string>();
  const paths=v.catalog.entries.filter(e=>!e.folder && e.path.startsWith(bp) && scriptFile(e.path.slice(bp.length)));
  check(paths.length<=128,'too_large');
  for (const row of paths.sort((a,b)=>a.path.localeCompare(b.path))) {
    const name=row.path.slice(bp.length);
    check(!emitted.has(output(name).toLowerCase()),'conflict');
    emitted.set(output(name).toLowerCase(),name);
    sources.set(name,await read(row.path));
  }
  const manifest=v.project.generatedPacks?scriptPreview(v.project,sources):await read(manifestPath);
  return {bp,reads,manifestPath,manifest,sources,emitted,dirty};
}

// Compiler results are pure for the exact source set, manifest, target and probe.
// The host still resolves and verifies every input and revision at commit time.
const audits=new WeakMap<View['files'],Map<string,Dict>>();
async function compile(v:View,manifest:string,sources:Map<string,string>,probe?:Dict):Promise<Dict> {
  const key=digest(JSON.stringify([v.ctx.task,v.project.version,v.project.platform,v.project.experiments,v.catalog.blockedJavaProfiles,
    v.catalog.platforms?.map(r=>[r.path,r.kind,r.key,r.scope,r.loaders,r.food]),manifest,[...sources].sort(([a],[b])=>a.localeCompare(b)),probe]));
  let cache=audits.get(v.files);
  if (!cache) audits.set(v.files,cache=new Map());
  const found=cache.get(key);
  if (found) return structuredClone(found);
  const result=await diagnose(v,manifest,sources,probe);
  v.ctx.assertCurrent();
  if (cache.size>=16) cache.delete(cache.keys().next().value!);
  cache.set(key,result);
  return structuredClone(result);
}
async function diagnose(v:View,manifest:string,sources:Map<string,string>,probe?:Dict):Promise<Dict> {
  const project=v.project;
  const {header,modules,dependencies:deps=[]}=strictJson(manifest);
  check(header && typeof header.uuid==='string' && Array.isArray(modules) && Array.isArray(deps) &&
    modules.some(m=>m?.type==='data'),'invalid_resource');
  const declared=modules.filter(m=>m?.type==='script');
  const scopes=scriptScopes(v);
  const nativePaths=[...sources].flatMap(([path,text])=>{
    const scope=scopes.get('/pack/'+path)??scriptMarker(text);
    return !scope||scope==='common'||scope==='bedrock'?[path]:[];
  });
  const hasMain=nativePaths.some(path=>output(path)==='scripts/main.js');
  // Standalone Java modules load through the Java bundle. They use the target
  // SDK for type checking without requiring a native script entry or manifest edit.
  const standalone=sources.size>0&&!nativePaths.length&&!declared.length;
  const entry=declared[0]?.entry ?? (hasMain ? 'scripts/main.js' : null);
  const issues:Dict[]=[];
  let errors=0,warnings=0;
  function issue(path:string,message:string,code:string|number,line=1,warning=false) {
    if (warning) warnings++; else errors++;
    if (issues.length<10) issues.push({path,line,code,level:warning?'warning':'error',message:clean(message).slice(0,245)});
  }
  if (declared.length>1 || declared.some(m=>m.language!=='javascript' || typeof m.entry!=='string' ||
      !scriptFile(m.entry) || !m.entry.endsWith('.js') || !projectPath(m.entry) || !m.uuid))
    issue('manifest.json','Expected one JavaScript module with a scripts/*.js entry and UUID.','module');
  if ((nativePaths.length || declared.length) && ![...sources.keys()].some(p=>output(p)===entry))
    issue('manifest.json','Missing emitted script entry.','entry');
  for (const i of inspectNative('manifest',strictJson(manifest),project))
    issue('manifest.json',display(i.message),i.code,1,i.level!=='error' && i.code!=='unverified');
  const {dependencies,readType}=await import('../../language/versions');
  const config={target:project.version,platform:project.platform,experiments:project.experiments};
  const selection=dependencies(manifest.replace(/^\uFEFF/,''),config,hasMain||standalone);
  // A pack without an entry can still check the target's SDK before creating
  // its first script. Keep prospective modules separate from active pins.
  const candidates:Dict[]=[];
  if (!entry) {
    const requested=new Map<string,unknown>();
    if (probe?.apiVersion || !deps.some(d=>d?.module_name===server))
      requested.set(server,probe?.apiVersion ?? release(project.version)?.server);
    if (probe?.uiVersion) requested.set(ui,probe.uiVersion);
    if (requested.size) {
      const prospective=deps.filter(d=>!requested.has(d?.module_name)).concat(
        [...requested].map(([module_name,version])=>({module_name,version})));
      const preview=dependencies(JSON.stringify({dependencies:prospective}),config);
      for (const p of preview.issues) if (!p.warning) issue('manifest.json',p.message,'sdk');
      for (const [name,version] of requested) {
        const sdk=preview.selected.get(name);
        if (sdk && !preview.issues.some(p=>!p.warning)) candidates.push({name,version:sdk.version});
        else if (!sdk && !preview.issues.length)
          issue('manifest.json','Unavailable offline SDK '+name+' '+String(version),'sdk');
      }
    }
  }
  for (const dep of deps) {
    if (dep?.module_name!==undefined && !selection.selected.has(dep.module_name))
      issue('manifest.json','No compatible offline SDK for '+String(dep.module_name)+' '+String(dep.version),'sdk');
  }
  const structure=structureReport();
  if (sources.size) {
    await withProgram(selection,sources,(program,docs)=>{
      for (const [file,doc] of docs) {
        v.ctx.assertCurrent();
        structure.include(file.slice(6),program.projectSource(file));
        for (const d of scriptIssues(program,file,doc)) {
          if (d.level==='error') errors++; else warnings++;
          if (issues.length<10) issues.push(d);
        }
      }
    },scopes);
  }
  // Reuse the export compiler, including actual resource IDs and per-loader
  // module isolation. A native Bedrock script is never lowered to the Java VM.
  const java:Dict={};
  const records=(v.catalog.platforms??[]).filter(r=>['script','item','block','entity','particle'].includes(r.kind));
  const bp=v.catalog.roots.bp??'';
  const resources=new Map(records.map(r=>[r.path,r]));
  // Only loader masks and source annotations vary within a single audit.
  // Equal selections share the compiler result, never a write authorization.
  const groups=new Map<string,Dict>();
  for(const loader of loaders){
    const active=records.filter(r=>r.scope==='common'||r.scope==='java'&&(!r.loaders||r.loaders.includes(loader)));
    const included=new Set(active);
    const absent=new Set<string>(),selected=new Map<string,Subscription>();
    for(const [path,text] of sources){
      const r=resources.get(bp+path),scope=r?.scope??scriptMarker(text);
      if(r?included.has(r):scope==='common'||scope==='java'||scope===loader)
        selected.set(path,{text,scope,priority:scope==='common'?0:scope==='java'&&!r?.loaders?1:2});
      else absent.add(output(path));
    }
    if(!selected.size)continue;
    const key=JSON.stringify([active.filter(r=>r.loaders).map(r=>r.id),[...selected.keys()]]);
    const reused=groups.get(key);
    if(reused){java[loader]={...reused};continue;}
    let current='',result:Dict;
    try{
      for(const [path,row] of selected){
        current=path;
        row.text=projectScripts(row.text,path,absent);
      }
      const keys=(kind:string)=>new Set(active.flatMap(r=>r.kind===kind&&r.key?[r.key]:[]));
      const items=new Map(active.flatMap(r=>r.kind==='item'&&r.key?[[r.key,{food:r.food||undefined}] as const]:[]));
      const blocks=keys('block');
      const bundle=compileBundle(selected,items,{blocks,particles:keys('particle'),entities:keys('entity'),items:new Set([...items.keys(),...blocks])},
        loader,(path,why)=>{current=path;throw new Error(why);});
      result={files:selected.size,programs:bundle.scripts.length,rules:bundle.rules.length,verified:true};
    }catch(error){
      const message=error instanceof Error?error.message:'Unavailable module';
      const line=Number(/\bL(\d+)/.exec(message)?.[1]??1);
      const reason=message.replace(/^portable script L\d+: /,'');
      const existing=issues.find(i=>i.path===current&&i.line===line&&i.message===reason&&i.level==='error');
      if(!existing)issue(current,reason,'java-bridge',line);
      result={files:selected.size,verified:false};
    }
    groups.set(key,result);java[loader]=result;
  }
  for(const loader of v.catalog.blockedJavaProfiles??[]){
    const result=java[loader];
    if(object(result)){
      result.verified=false;
      issue('profiles/java-'+loader+'.json','Incompatible Java profile. Expected runtime line '+runtimeVersion.slice(0,runtimeVersion.lastIndexOf('.'))+' and Minecraft '+gameVersion+'.','java-profile');
    }
  }
  const sdk=digest(JSON.stringify([...selection.selected.values()].map(m=>[m.name,m.version,digest(readType(m))]).sort()));
  const revision=digest(JSON.stringify([config,manifest,[...sources].sort(([a],[b])=>a.localeCompare(b)).map(([p,text])=>[p,digest(text)]),probe??null,sdk]));
  return {revision,sdk,java,target:project.version,serverApi:targetContext(project).server ?? null,entry,
    declared:!!declared.length,implicit:!declared.length && hasMain,candidates,
    modules:[...selection.selected.values()].map(m=>({name:m.name,version:m.version})),
    scripts:sources.size,...structure.summary(),diagnostics:{errors,warnings,issues},verified:errors===0,ready:(!!entry||standalone) && !errors};
}

export async function checkScript(v:View,path:string,text:string,persist:boolean) {
  const files=await loadScripts(v,{path,text});
  check(files.sources.has(path.slice(files.bp.length)),'not_found');
  if (persist) for (const doc of v.open.documents)
    if (doc.path!==path && files.reads.has(doc.path)) check(!doc.dirty && !doc.locked,'conflict');
  return {...await compile(v,files.manifest,files.sources),surface:'candidate',inputs:digest(JSON.stringify([...files.reads]))};
}

// Reuse the exporter's stable UUID and the language service's exact SDK.
// Keep the root acyclic when an application imports the first helper.
async function planScript(v:View,input:Dict,creating:boolean):Promise<Batch> {
  const {bp,manifestPath,manifest:original,reads,sources,emitted}=await loadScripts(v,undefined,true);
  const project=v.project;
  record(original.replace(/^\uFEFF/,''),524288);
  const {header,modules,dependencies=[]}=strictJson(original);
  check(typeof header?.uuid==='string' && Array.isArray(modules) && modules.some(m=>m?.type==='data') &&
    Array.isArray(dependencies),'invalid_resource');
  const scripts=modules.filter(m=>m?.type==='script');
  check(scripts.length<=1 && (!scripts.length || typeof scripts[0].entry==='string'),'invalid_resource');
  let manifest=original;
  const updates:Dict[]=[];
  function update(keys:(string|number)[],value:unknown) {
    const next=patch(manifest,keys,value);
    if (next!==manifest) updates.push({pointer:'/'+keys.join('/'),...diff(manifest,next)});
    manifest=next;
  }
  const changes:Batch['changes']=[];
  async function add(path:string,text:string) {
    checkedText(text);
    changes.push({file:await projectFile(project.path,path,'plan'),hash:reads.get(path) ?? null,data:Buffer.from(text)});
  }
  let filename='';
  const platform=creating?v.creation.resolve(input.platform,'script',!!v.catalog.platforms,true):'bedrock';
  const javaOnly=creating&&platform!=='common'&&platform!=='bedrock';
  if (creating) {
    const stem=String(input.id),language=input.language ?? 'js';
    if(!validStem(stem)||/\.(?:[jt]s|d)$/.test(stem))
      feedbackFault('bad_args','id: use a lowercase stem without extension, e.g. main or effects_1.');
    check((language==='js'||language==='ts')&&typeof input.source==='string'&&input.source.trim(),'bad_args');
    check(!/^\/\/ @modlattice /.test(input.source),'bad_args');
    if(platform!=='bedrock'){
      check(v.catalog.platforms,'unsupported');
      checkJavaProfiles(v.catalog);
    }
    const code=platform==='bedrock'?input.source:'// @modlattice '+platform+'\n'+input.source;
    const created=createContent({kind:'script',language,id:stem,name:'',source:code},project);
    filename=created.path;
    check(projectPath(bp+filename),'denied');
    check(!emitted.has(output(filename).toLowerCase()),'conflict');
    sources.set(filename,created.text);
    emitted.set(output(filename).toLowerCase(),filename);
    await add(bp+filename,created.text);
  }
  if(project.generatedPacks){
    check(creating&&input.entry===undefined&&input.apiVersion===undefined&&input.uiVersion===undefined,'bad_args');
    const summary={...await compile(v,scriptPreview(project,sources),sources),surface:'candidate',platform};
    return {changes,reads,summary,path:bp+filename,resource:'BP/'+filename};
  }
  let requested=input.entry;
  if (typeof requested==='string') {
    const sourcePath=library(v.catalog)?.resolve(requested);
    if (sourcePath && sourcePath!==requested) {
      check(sourcePath.startsWith(bp) && sources.has(sourcePath.slice(bp.length)),'wrong_resource');
      requested=output(sourcePath.slice(bp.length));
    }
  }
  const main=emitted.get('scripts/main.js');
  const nativeMain=main&&!v.catalog.platforms?.some(r=>r.path===bp+main&&r.scope==='java');
  let entry=scripts[0]?.entry ?? requested ?? (nativeMain ? 'scripts/main.js' : output(filename));
  if(!javaOnly&&filename&&typeof entry==='string'&&entry!==output(filename)&&!requested&&
    ts.preProcessFile(sources.get(filename)!,true,true).importedFiles.some(f=>
      f.fileName.startsWith('.')&&output(posix.join(posix.dirname(filename),f.fileName))===entry)){
    entry=output(filename);
    if(scripts.length)update(['modules',modules.indexOf(scripts[0]),'entry'],entry);
  }
  check(typeof entry==='string' && scriptFile(entry) && projectPath(entry) && entry.endsWith('.js') &&
    (!requested || requested===entry),'bad_args');
  const source=emitted.get(entry.toLowerCase());
  check(source && output(source)===entry,'not_found');
  if (!scripts.length) {
    const uuid=scriptUUID(header.uuid);
    check(header.uuid!==uuid && !modules.some(m=>m?.uuid===uuid),'conflict');
    update(['modules',modules.length],{uuid,type:'script',version:[1,0,0],language:'javascript',entry});
  }
  if (!javaOnly && filename && source!==filename) {
    const main=sources.get(source)!;
    let relative=posix.relative(posix.dirname(entry),output(filename));
    if (!relative.startsWith('.')) relative='./'+relative;
    const eol=main.includes('\r\n')?'\r\n':'\n';
    const next=main+(main && !main.endsWith('\n')?eol:'')+'import "'+relative+'";'+eol;
    sources.set(source,next);
    await add(bp+source,next);
  }
  function dependency(name:string, requested:unknown, fallback?:string) {
    const deps=read(strictJson(manifest),'dependencies') ?? [];
    check(Array.isArray(deps),'invalid_resource');
    const list:unknown[]=deps;
    const matches=list.filter(d=>read(d,'module_name')===name);
    check(matches.length<=1,'invalid_resource');
    const current = read(matches[0],'version');
    const version=requested ?? current ?? fallback;
    check(typeof version==='string','unsupported');
    if (matches.length && version!==current) {
      // Changing an existing API pin is a separate, explicit configuration operation.
      check(!creating && !!requested,'unsupported');
      update(['dependencies',list.indexOf(matches[0]),'version'],version);
    } else if (!matches.length) update(['dependencies',list.length],{module_name:name,version});
  }
  const profile=release(project.version);
  dependency(server,input.apiVersion,profile?.server);
  if (input.uiVersion || creating && /['"]@minecraft\/server-ui['"]/.test(String(input.source)))
    dependency(ui,input.uiVersion,profile?.ui);
  // The checker may need a temporary SDK pin. A Java-only script must
  // not edit an existing Bedrock entry, module list or dependency pins.
  if (!javaOnly&&manifest!==original) await add(manifestPath,manifest);
  const summary={...await compile(v,manifest,sources),surface:'candidate',...(creating?{platform}:{})};
  const path=creating ? bp+filename : manifestPath;
  return {changes,reads,summary,patches:new Map([[manifestPath,updates]]),resource:creating ? 'BP/'+filename : 'BP/manifest.json',path};
}

const sdkPath=/^(?:[^.]+\.|(?:world|system)\.(?:after|before)Events\.)?[^.]+$/i;
function declarationIndex(source:string) {
  type Row={owner:string;signature:string;line:number};
  const search:{owner:string;signature:string;symbol:string;row:Row}[]=[];
  let owner='';
  const lines=source.split('\n');
  for (const [i,line] of lines.entries()) {
    const scope=/^(?:export |declare |abstract )*(?:class|interface|enum|namespace|type) ([\w$]+)/.exec(line);
    if (scope) owner=scope[1];
    if (line.startsWith('}')) owner='';
    if(!line.trim()||/^\s*(?:\*|\/)/.test(line))continue;
    let signature=line.trim().slice(0,512);
    if(/^\w+\($/.test(signature))for(let j=i+1;j<lines.length&&signature.length<512;j++){
      signature+=lines[j].trim()+' ';
      if(lines[j].includes(';'))break;
    }
    const symbol=signature.replace(/^(?:(?:export|declare|abstract|readonly|static|class|interface|enum|type|namespace|const|function) )+/,'').split(/[^\w$]/,1)[0];
    search.push({owner:owner.toLowerCase(),signature:signature.toLowerCase(),symbol:symbol.toLowerCase(),row:{owner,signature,line:i+1}});
  }
  const cache=new Map<string,Row[]>();
  return (name:string,offset:number,limit:number)=>{
    const key=name.trim().toLowerCase();
    check(sdkPath.test(key),'bad_args');
    const parts=key.split('.'),member=parts.pop()!,receiver=parts.join('');
    let matches=cache.get(key);
    const reused=!!matches;
    if (!matches) {
      const exact:Row[]=[],other:Row[]=[];
      for(const hit of search){
        if(receiver&&hit.owner!==receiver||!hit.signature.includes(member))continue;
        (hit.symbol===member?exact:other).push(hit.row);
      }
      matches=exact.concat(other);
      if (cache.size>=96) cache.delete(cache.keys().next().value!);
      cache.set(key,matches);
    }
    const end=offset+limit;
    return {query:name,count:matches.length,offset,matches:matches.slice(offset,end),next:end<matches.length?end:null,...(reused?{reused}: {})};
  };
}
// Keep the local SDK index across MCP dispatches, isolated by session.
type Declarations={lookup:ReturnType<typeof declarationIndex>;sdk:string};
const declarations=new WeakMap<object,Map<string,Declarations>>();
function apiContract(query:string,bridge:Dict,lookup:Declarations['lookup'],target:string){
  if(target==='common'&&(bridge.module==='@modlattice/java'||bridge.scope==='java'))
    return {...bridge,supported:false,scope:'java'};
  const key=query.trim().split('.').at(-1)!;
  if(!bridge.owners||!Array.isArray(bridge.owners)||!bridge.owners.length)return bridge;
  if(bridge.owners.length>1)return {...bridge,hint:'Query Owner.member for the exact signature.'};
  const owner=String(bridge.owners[0]);
  const exact=(kind:string)=>lookup(kind+'.'+key,0,2).matches.find(m=>m.signature.replace(/^(?:static |readonly )+/,'').startsWith(key+'('));
  const row=exact(owner)??(owner==='Player'?exact('Entity'):undefined);
  if(!row)return bridge;
  const ast=ts.createSourceFile('signature.ts','interface S {'+row.signature+'}',ts.ScriptTarget.Latest);
  const node=ast.statements[0];
  if(!ts.isInterfaceDeclaration(node)||!node.members.length||!ts.isMethodSignature(node.members[0]))return bridge;
  const method=node.members[0],limit=argumentLimit(owner,key);
  const params=method.parameters.map(p=>({name:p.name.getText(ast),type:p.type?.getText(ast)??'unknown',optional:!!p.questionToken}));
  const parameters=params.slice(0,limit),returns=method.type?.getText(ast)??'void';
  const signature=key+'('+parameters.map(p=>p.name+(p.optional?'?':'')+': '+p.type).join(', ')+'): '+returns;
  const extra=params.slice(parameters.length);
  return {...bridge,signature,parameters,returns,minArgs:parameters.filter(p=>!p.optional).length,maxArgs:parameters.length,
    ...(extra.length?{bedrockSignature:row.signature,unsupportedParameters:extra.map(p=>p.name)}:{}),
    ...(target==='common'&&extra.some(p=>!p.optional)?{supported:false}:{})};
}
export function scriptTools(s:Session):Tool[] {
  const drafts=scriptDrafts(s.work??s,(v,args)=>planScript(v,args,true));
  const indexes=declarations.get(s.work??s)??new Map<string,Declarations>();
  const maxQueries=64;
  declarations.set(s.work??s,indexes);
  return [
    scriptLsp(s,loadScripts),
    {
      name:'script_platform',access:'read',version:'5',tags,
      description:'Scope and blockers. Request resources for IDs, examples for JS/TS, interactions for a reusable throwable recipe, effects for sockets and timed actions, full for bridge details.',
      input:shape({offset:int(0,1000000),loader:choice(...loaders),detail:choice('summary','resources','examples','effects','interactions','full')},[]),
      async run(args,ctx){
        if(args.detail==='interactions'){
          ctx.assertCurrent();
          return {steps:[
            {name:'item_create',arguments:{id:'example:orb',preset:'usable'}},
            {name:'script_create',arguments:{id:'orb_cast',preset:'throwable',useItem:'example:orb',traceUse:true}},
            {name:'project_validate',arguments:{}}
          ],namespace:'Replace example with the current namespace. Keep the same scope throughout.',
          visual:'Optional flightEntity is an effect entity with >=34 ticks. Bind artwork before use.',
          check:'Run a target and use the item. Call runtime_inspect({kind:"interaction"}). Expect use, launch, then hit, blocked or expire. Build success does not check input.',
          custom:'Subscribe with world.afterEvents.itemUse from @modlattice/core. Filter event.itemStack.typeId. The usable preset never consumes the item.'} as Dict;
        }
        if(args.detail==='effects'){ctx.assertCurrent();return {effects:effectGuide} as Dict;}
        const v=await view(s,ctx),offset=Number(args.offset??0);
        const all=v.catalog.platforms??[];
        const base={...platformSummary(v.creation.defaultScope,v.project,v.creation),
          blockedJavaProfiles:v.catalog.blockedJavaProfiles??[],total:all.length};
        const detail=args.detail??(args.offset===undefined?'summary':'resources');
        if(detail==='summary')return base;
        const index=library(v.catalog);
        const resources=detail==='examples'?[]:all.slice(offset,offset+60).map(r=>({
          resourceId:r.id,virtualPath:index?.address(r.path)?.path??r.id,kind:r.kind,identifier:r.key??null,
          scope:r.scope,food:!!r.food,loaders:r.scope==='bedrock'?[]:r.scope==='common'?[...loaders]:[...r.loaders??loaders],
          ...(r.links?{links:{...r.links}}:{}),javaTab:r.tab??'auto'
        }));
        const page={resources,next:offset+resources.length<all.length?offset+resources.length:null};
        if(detail==='resources')return {...base,...page};
        const item=all.find(r=>r.kind==='item'&&r.food&&r.scope==='common'&&r.key)??
          all.find(r=>r.kind==='item'&&r.food&&r.scope==='java'&&r.key);
        const block=all.find(r=>r.kind==='block'&&r.scope==='common'&&r.key)?.key??'minecraft:grass_block';
        const reward=all.find(r=>r.kind==='item'&&r.scope==='common'&&r.key)?.key??'minecraft:apple';
        const example=(text:string)=>text.replace('example:plant',block).replace('example:seed',reward);
        return {...base,...(detail==='full'?{...page,bridge:scriptCapabilities(args.loader as typeof loaders[number]|undefined)}:{}),
          examples:{interval:example(intervalExample),interaction:example(blockExample),placement:example(blockExample).replace('playerInteractWithBlock','playerPlaceBlock')},
          example:item?portableExample.replace('example:berry',item.key!):null};
      }
    },
    ...batchToolsFor(s,'script_create',shape({...create,...(!s.session.project.generatedPacks&&versions),...draftFields,platform:s.port.creation.field(true)},[]),
      'Create JS/TS with {id,source} or commit {previewId}. For reusable projectiles use {id,preset:"throwable",useItem:"ns:orb",traceUse:true} after item_create preset=usable. Optional flightEntity for a custom 3D effect. See script_platform(detail=interactions). Checks SDK and Java before saving. staticStructure gives top-level array counts, distinct literal ID counts and subscription lines. Omit platform for defaultScope. For API lookup use script_api, never an empty write.',
      tags,drafts.create,'script_preview',drafts.preview),
    ...(s.session.project.generatedPacks?[]:batchToolsFor(s,'script_configure',shape({entry,...versions},[]),
      'Change an existing entry or API pins only. Supply entry or a version. For inspection use script_check({}).',
      tags,(v,args)=>planScript(v,args,false))),
    {
      name:'script_check',access:'read',version:'2',tags,
      description:'Check scripts against SDK and applicable Java compilers. staticStructure lists top-level arrays, literal ID counts and subscriptions by line. Entry or pins simulate configuration.',
      input:s.session.project.generatedPacks?shape():shape({entry,...versions},[]),
      async run(args,ctx) {
        const v=await view(s,ctx);
        const {manifest,sources,emitted,dirty}=await loadScripts(v);
        if (Object.keys(args).length && (args.entry || emitted.has('scripts/main.js') ||
          array(read(strictJson(manifest),'modules')).some(m=>read(m,'type')==='script')))
          return (await planScript(v,args,false)).summary;
        const probe=Object.keys(args).length ? args : undefined;
        return {...await compile(v,manifest,sources,probe),surface:probe?'candidate':dirty?'draft':'disk'};
      }
    },
    {
      name:'script_api',access:'read',version:'6',tags,
      description:`Batch up to ${maxQueries} unresolved symbols in queries, e.g. ["Dimension.spawnEntity","world.afterEvents.playerBreakBlock"]. Default project scope. Common includes Java restrictions. Use target=bedrock for native declarations.`,
      input:shape({query:str(90),queries:{type:'array',minItems:1,maxItems:maxQueries,items:str(90)},
        target:choice('common','bedrock','java',...loaders),module:choice(server,ui,extension,core),apiVersion:str(32),offset:int(0,100000)},[]),
      async run(args,ctx):Promise<Dict> {
        ctx.assertCurrent();
        const target=String(args.target??s.port.creation.defaultScope);
        const terms=Array.isArray(args.queries)?[...new Set(args.queries.map(q=>String(q).trim()))]:[String(args.query??'')];
        const loader=loaders.find(l=>l===target);
        const bridge=target==='bedrock'?[]:terms.map(q=>{
          const result=lookupCapability(q,loader,args.module as string|undefined);
          if(target==='common'&&!args.module&&!args.apiVersion&&result.module===server)result.module=core;
          return result;
        });
        const batch=Array.isArray(args.queries);
        check(batch!==(typeof args.query==='string') && (!batch || args.offset===undefined),'bad_args');
        const modules=terms.map((_,i)=>String(args.module??bridge[i]?.module??server));
        const needed=new Set(modules);
        if(needed.size>1&&args.apiVersion!==undefined)
          feedbackFault('bad_args','For mixed modules use the project pins or query each module separately.');
        const profile=release(s.port.target),root=s.roots.bp;
        check(root!==undefined,'unsupported');
        const pins:unknown=!s.session.project.generatedPacks&&args.apiVersion===undefined?strictJson((await s.files.source(root+'manifest.json',ctx,true)).text)?.dependencies:[];
        check(pins===undefined||Array.isArray(pins),'invalid_resource');
        const {dependencies,readType}=await import('../../language/versions');
        const selected=new Map<string,Declarations&{version:string}>();
        for(const module of needed){
          if(module===extension||module===core){
            check((module===core||target!=='bedrock')&&(args.apiVersion===undefined||args.apiVersion===runtimeVersion),'unsupported');
            let source=module===core?coreTypes:javaTypes;
            if(module===core&&profile?.server){
              const spec=dependencies(JSON.stringify({dependencies:[{module_name:server,version:profile.server}]}),{target:s.port.target}).selected.get(server);
              if(spec)source+='\n'+readType(spec);
            }
            source=source.replace(/^  /gm,'');
            selected.set(module,{lookup:declarationIndex(source),sdk:digest(source),version:runtimeVersion});
            continue;
          }
          const matches=(pins??[]).filter(d=>d?.module_name===module);
          check(matches.length<=1,'invalid_resource');
          const version=String(args.apiVersion??matches[0]?.version??(module===server?profile?.server:profile?.ui));
          check(moduleDecision(s.port.profile,module,version).allowed,'unsupported');
          const spec=dependencies(JSON.stringify({dependencies:[{module_name:module,version}]}),
            {target:s.port.target,platform:s.port.profile.platform,experiments:s.port.profile.experiments}).selected.get(module);
          check(spec,'unsupported');
          const key=JSON.stringify([module,version,spec.file]);
          let index=indexes.get(key);
          if(!index){
            if(indexes.size>=4)indexes.delete(indexes.keys().next().value!);
            const source=readType(spec);
            indexes.set(key,index={lookup:declarationIndex(source),sdk:digest(source)});
          }
          selected.set(module,{...index,version});
        }
        const module=modules[0],{lookup,sdk,version}=selected.get(module)!;
        if(target!=='bedrock'){
          check(!args.offset,'bad_args');
          return {target,gameVersion,...(needed.size===1?{version}:{versions:Object.fromEntries([...selected].map(([k,v])=>[k,v.version]))}),
            results:terms.map((q,i)=>apiContract(q,bridge[i],selected.get(modules[i])!.lookup,target))};
        }
        if (!batch) return {module,version,sdk,...lookup(String(args.query),Number(args.offset??0),8)};
        const unique=new Map(terms.map(q=>[q.toLowerCase(),q]));
        const results=[...unique.values()].map(q=>sdkPath.test(q.trim())?lookup(q,0,unique.size>12?1:2):
          {query:q,error:'bad_args',hint:'Use a symbol or Owner.member',matches:[],count:0,next:null});
        check(results.some(r=>!('error' in r)),'bad_args');
        return {module,version,sdk,results,...(results.some(r=>'error' in r)?{incomplete:true}:{})};
      }
    }
  ];
}
