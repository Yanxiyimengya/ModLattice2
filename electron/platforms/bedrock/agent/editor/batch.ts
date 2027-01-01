import path from 'node:path';
import type { EditorFiles, NativeServices, ProjectSession } from '../ports';
import type {Change} from '../../../../changes';
import { missing, projectFile } from '../../../../files';
import { readDisk } from '../../editor/disk';
import {EditorError, display} from '../../../../i18n';
import {projectPath} from '../../../../agent/content';
import {canonical, check, clean, codeOf, digest, fail, noSecrets, object, type Dict} from '../../../../agent/node/data';
import type {Invocation, Tool} from '../../../../agent/core/protocol';
import type {Shape} from '../../../../agent/core/schema';
import type {DocumentList} from '../../../../agent/protocol';
import {batchTarget} from './domains';
import {feedbackFault,requireVerified} from './diagnostics';
import type {ProjectFiles} from './files';
import {checkedText,diff} from '../../../../agent/local/text';
import {fileIdentity, type ProjectPort} from './workspace';
import {creationFolder} from '../../assets';
import {classify} from '../../catalog';
import {virtualFolder} from './library';

export type Catalog = Awaited<ReturnType<EditorFiles['catalog']>> & {
  unscopedTextures?:ReadonlySet<string>;
};
export interface Session {
  images?:string[];
  visual?:import('../../../../agent/providers/image').VisualContext;
  renderUI?:(job:import('../../native/uiData').PaintJob)=>Promise<string>;
  work?:import('../../../../agent/activity').RunWork;
  uploads?:import('../contract').InputFile[];
  service:NativeServices;
  roots:Catalog['roots'];
  session:ProjectSession;
  port:ProjectPort;
  files:ProjectFiles;
  afterDeletion:(paths:string[])=>Promise<DocumentList>;
}
export interface View {
  creation:ProjectPort['creation'];
  project:ProjectSession['project'];
  catalog:Catalog;
  open:DocumentList;
  files:ProjectFiles;
  ctx:Invocation;
}
export async function view(s:Session,ctx:Invocation,catalog?:Catalog):Promise<View> {
  const index=catalog ?? await s.service.agentIndex(s.session.id);
  const open=await s.files.open();
  ctx.assertCurrent();
  check(ctx.identity.actor==='editor' && !index.roots.world,'denied');
  return {catalog:index,open,project:s.session.project,creation:s.port.creation,files:s.files,ctx};
}
export interface Batch {
  virtualFolder?:string;
  creationScope?:'common'|'java';
  resource:string;
  path:string;
  changes:Change[];
  summary:Dict;
  // Ordered native patches keep unchanged entries out of a multi-field review.
  patches?:Map<string,Dict[]>;
  // Include every additional source consulted by the compiler in the CAS.
  reads?:Map<string,string>;
  verifyInputs?:()=>Promise<void>;
}
export type Planner=(v:View,input:Dict)=>Promise<Batch>;
export function problem(error:unknown) {
  if (!(error instanceof EditorError)) return codeOf(error);
  const raw=clean(display(error.detail));
  if (/(?:[a-z]:[\\/]|\\\\|file:\/|\/(?:home|users|tmp|var|etc)\/)/i.test(raw)) return 'invalid_resource';
  noSecrets(raw);
  return raw.slice(0,440);
}
function openStamp(list:DocumentList, paths:Map<string,string|null>,translations:boolean) {
  check(!list.pending?.settings && !list.pending?.inspector && !(translations && list.pending?.translations),'conflict');
  const states=[];
  for (const doc of list.documents) {
    const name=doc.path.toLowerCase();
    if (!paths.has(name)) continue;
    check(!doc.locked && !doc.dirty && !doc.saving && !doc.external && doc.disk===paths.get(name),'conflict');
    states.push([doc.path,doc.handle,doc.revision,doc.disk]);
  }
  return digest(JSON.stringify(states));
}
async function describe(v:View,plan:Batch) {
  const {project,open,ctx,catalog}=v;
  const paths=new Map<string,string|null>();
  const files:Dict[]=[];
  let translations=false;
  const seen=new Set<string>();
  const occupied=new Set(catalog.entries.map(e=>e.path.toLowerCase()));
  for (const [p,h] of plan.reads ?? []) paths.set(p.toLowerCase(),h);
  for (const {file,hash,data} of plan.changes) {
    ctx.assertCurrent();
    const p=path.relative(project.path,file).split(path.sep).join('/');
    const key=p.toLowerCase();
    check(projectPath(p) && !seen.has(key) && file===await projectFile(project.path,p,'plan'),'denied');
    if (!data) {
      check(hash && plan.summary.kind==='languageSync' && plan.summary.action==='undoSync' &&
        /(^|\/)texts\/(?:languages\.json|[a-z]{2,3}_[A-Z]{2}\.lang)$/.test(p),'denied');
      check(!open.documents.some(d=>d.path.toLowerCase()===key),'conflict');
    }
    noSecrets(p);
    check(!Object.hasOwn(catalog.imports,p),'conflict');
    seen.add(key);
    paths.set(key,hash);
    translations ||= /(^|\/)texts\//.test(p);
    let before='';
    if (hash===null) {
      check(!occupied.has(key),'conflict');
      await fileIdentity(project.path,p).then(()=>fail('conflict'),e=>check(missing(e),'conflict'));
    } else {
      await fileIdentity(project.path,p);
      const disk=await readDisk(file);
      check(disk.kind==='text' && disk.hash===hash,'conflict');
      checkedText(before=disk.content);
    }
    const binary=/\.png$/i.test(p)?'png':/\.tga$/i.test(p)?'tga':p.endsWith('.mcstructure')?'structure':undefined;
    if (!data) {
      files.push({path:p,hash,nextHash:null,remove:true,created:false,bytes:0,edit:diff(before,'')});
      continue;
    }
    if (!binary) checkedText(data.toString('utf8'));
    const patches=plan.patches?.get(p);
    files.push({path:p,hash,nextHash:digest(data),bytes:data.length,created:hash===null,
      ...(binary ? {kind:binary} : patches?.length ? {patches} : {edit:diff(before,data.toString('utf8'))})});
  }
  const stamp=openStamp(open,paths,translations);
  const details:Dict={...plan.summary,resource:plan.resource,path:plan.path,files,changed:!!files.length,
    baseline:digest(JSON.stringify([stamp,[...paths].sort(),catalog.importsHash,project.metadataHash]))};
  const creation=plan.creationScope?{file:plan.path,scope:plan.creationScope}:undefined;
  return {details,changes:plan.changes,creation,guard:async()=>{
    await plan.verifyInputs?.();
    check(openStamp(await v.files.open(),paths,translations)===stamp,'conflict');
    ctx.assertCurrent();
  }};
}

// A single approval covers every byte (including companion files). Preview and
// the serialized commit independently derive paths from the host catalog.
export function batchToolsFor(s:Session, name:string, input:Shape, description:string, tags:string[],
    plan:Planner, preview?:string,previewPlan:Planner=plan):Tool[] {
  if (name==='content_create' || name==='script_create') input.properties.virtualFolder=virtualFolder;
  async function describeCreation(v:View,batch:Batch,args:Dict) {
    const result=await describe(v,batch);
    const destination=batch.virtualFolder??args.virtualFolder;
    if (typeof destination==='string') {
      const kind=classify(batch.path,v.catalog.roots);
      check(kind && kind!=='appearance','wrong_resource');
      const folder=await creationFolder(v.project,v.catalog,batch.path,kind,destination);
      if (folder.change) result.changes.push(folder.change);
      result.details.placement={virtualFolder:folder.virtualFolder,treeHash:v.catalog.treeHash,
        nextTreeHash:folder.change?.data?digest(folder.change.data):v.catalog.treeHash};
    }
    return result;
  }
  async function prepare(args:Dict,ctx:Invocation,catalog?:Catalog) {
    const v=await view(s,ctx,catalog);
    const batch=await plan(v,args);
    check(batchTarget(name,batch.resource),'denied');
    requireVerified(batch.summary);
    const result=await describeCreation(v,batch,args);
    if(!result.changes.length)feedbackFault('not_ready',name+' produced no file changes. Check whether the requested state already exists before retrying.');
    ctx.assertCurrent();
    return {target:batch.resource,...result};
  }
  async function confirm(result:Dict,ctx:Invocation):Promise<Dict> {
    try {
      check(ctx.reviewed?.target===result.resource && Array.isArray(result.files),'verification_failed');
      for (const row of result.files) {
        check(object(row) && typeof row.path==='string' && projectPath(row.path),'verification_failed');
        const root=s.session.project.path;
        if (row.remove===true) {
          check(name==='translation_edit' && result.action==='undoSync' && row.nextHash===null,'verification_failed');
          await fileIdentity(root,row.path).then(()=>fail('verification_failed'),e=>check(missing(e),'verification_failed'));
          continue;
        }
        await fileIdentity(root,row.path);
        const disk=await readDisk(await projectFile(root,row.path));
        check(disk.hash===row.nextHash,'verification_failed');
        ctx.assertCurrent();
      }
      const latest=await s.service.agentIndex(s.session.id);
      if((name==='content_create'||name==='script_create')&&result.platform&&s.port.creation.portable){
        const entry=latest.platforms?.find(r=>r.path===result.path);
        check(entry&&(entry.scope===result.platform||
          entry.scope==='java'&&entry.loaders?.length===1&&entry.loaders[0]===result.platform),'verification_failed');
      }
      if (object(result.placement)) check(latest.treeHash===result.placement.nextTreeHash,'verification_failed');
      const indexed=latest.entries.filter(e=>!e.folder).map(e=>e.path);
      check(result.files.every(f=>object(f) && indexed.includes(String(f.path))!==(f.remove===true)),'verification_failed');
      return {...result,verified:true};
    } catch (error) {
      ctx.assertCurrent();
      return {...result,verified:false,issue:codeOf(error)};
    }
  }
  const tools:Tool[]=[{
    name,access:'batch',version:'1',input,description,tags,evidence:{verified:true},
    async preview(args,ctx) {
      const {target,details}=await prepare(args,ctx);
      return {target,details};
    },
    async run(args,ctx) {
      const review=ctx.reviewed;
      check(review && object(review.details) && Array.isArray(review.details.files) && ctx.expiresAt &&
        !s.port.receipt(ctx.identity,ctx.operation),'conflict');
      const {files,baseline:_,...summary}=review.details;
      const written=files.map(f=>{
        check(object(f),'conflict');
        const {edit,patches,...row}=f;
        return row;
      });
      await s.service.agentCommit(s.session.id,async catalog=>{
        const next=await prepare(args,ctx,catalog).catch(()=>fail('conflict'));
        check(next.target===review.target && canonical(next.details)===canonical(review.details),'conflict');
        return next;
      });
      const result=s.port.recordBatch(ctx,{...summary,files:written,saved:true});
      return confirm(result,ctx);
    },
    async receipt(operation,who,_,ctx) {
      const result=s.port.receipt(who,operation);
      return result && confirm(result,ctx);
    },
  }];
  if (preview) tools.push({name:preview,access:'read',version:'1',input,tags,
    description:'Read-only preview for '+name+' with all companion file diffs. Same inputs. No writes.',
    async run(args,ctx) {
      const v=await view(s,ctx);
      try {
        const batch=await previewPlan(v,args);
        check(batchTarget(name,batch.resource),'denied');
        if (batch.summary.verified===false) return batch.summary;
        return (await describeCreation(v,batch,args)).details;
      } catch (e) {
        if (!(e instanceof EditorError)) throw e;
        return {verified:false,issue:problem(e)};
      }
    }});
  return tools;
}
