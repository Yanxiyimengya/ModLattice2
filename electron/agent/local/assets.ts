import {basename,extname,isAbsolute,parse,relative,resolve,sep} from 'node:path';
import {homedir} from 'node:os';
import {lstat,opendir,realpath,open} from 'node:fs/promises';
import {projectFile,checkEntry} from '../../files';
import {projectPath,publicName} from '../content';
import {canonical,check,digest,noSecrets,object,Fault,type Dict} from '../node/data';
import type {EffectTool,Invocation} from '../core/protocol';
import {shape,str} from '../core/schema';
import {referenceFolder,type ReferenceFolder} from './external';
import {zh} from '../../i18n/agent';

const maxBytes=16*1024*1024;
const privateDirectory=/^(?:AppData|Application Data|Local Settings|ProgramData|Program Files(?: \(x86\))?|Windows|System Volume Information|Recovery|\$Recycle\.Bin)$/i;
const assetPath=(path:string)=>projectPath(path)&&path.split('/').every(p=>!privateDirectory.test(p));
// A registered platform supplies its safe material formats. Never accept a
// format or extension policy from model arguments.
function assetKind(path:string,formats:readonly string[]){
  const kind=extname(path).slice(1).toLowerCase();
  return assetPath(path)&&kind&&formats.includes(kind)?kind:undefined;
}
const contains=(a:string,b:string)=>{
  const r=relative(a,b);return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);
};

// Parse literal absolute directory candidates in the latest user task only.
// Quoting permits spaces and sentence punctuation. Never infer a shorter parent
// from an invalid path or accept a path returned by the model or a reference file.
export function assetDirectoryCandidates(goal:string) {
  const starts=process.platform==='win32'?/(^|[\s`"'：:])([a-z]:[\\/])/gimu:/(^|[\s`"'：:])(\/(?!\/))/gmu;
  const paths=new Set<string>();
  for(const m of goal.matchAll(starts)){
    const from=m.index!+m[1]!.length;
    const rest=goal.slice(from);
    const quote=m[1];
    const end=quote==='`'||quote==='"'||quote==="'"?rest.indexOf(quote):rest.search(/[\r\n`"'<>|，。；！？;]/u);
    if((quote==='`'||quote==='"'||quote==="'")&&end<0)continue;
    const raw=(end<0?rest:rest.slice(0,end)).trim();
    if(raw.length<=520&&isAbsolute(raw)&&!/^[/\\]{2}/.test(raw))paths.add(raw);
  }
  return [...paths];
}
function publicRoot(path:string) {
  const root=parse(path).root;
  const parts=path.slice(root.length).split(sep);
  // No system or application data roots, dot directories, secrets, device
  // aliases, volume roots, or broad home-directory/ancestor grants.
  return parts.every(p=>publicName(p)&&!privateDirectory.test(p))&&!contains(path,resolve(homedir()));
}
export type AssetRequest={grant:string;project:string;candidate?:string};

// Lexical validation must precede any resolve/realpath call. In the ordinary
// permission path no directory is probed before policy validation.
export function safeAssetDirectory(raw:string) {
  if(typeof raw!=='string'||raw.length>520||!isAbsolute(raw)||/^[/\\]{2}/.test(raw))return;
  const parts=raw.slice(parse(raw).root.length).split(/[/\\]/);
  if(parts.some((p,i)=>!(i===parts.length-1&&!p)&&(!publicName(p)||privateDirectory.test(p))))return;
  const root=resolve(raw);
  if(!publicRoot(root))return;
  try{noSecrets(root);return root;}catch{return;}
}

export function taskAssetRequest(goal:string,project:string,binding:string):AssetRequest{
  const paths=assetDirectoryCandidates(goal);
  const candidate=paths.length===1?safeAssetDirectory(paths[0]!):undefined;
  return {grant:digest(JSON.stringify([binding,project,goal,'request-material-access-v1'])),project,...(candidate?{candidate}:{})};
}

// A user may type the trusted absolute root, a descendant absolute path, or
// its exact relative spelling. Reject raw traversal/aliases BEFORE resolve;
// never infer a new root from a model's argument or guess a sibling folder.
export function assetRelative(ref:ReferenceFolder,value:string,directory=false) {
  if(directory&&['','.','./','.\\'].includes(value))return '';
  if(typeof value!=='string'||!value||value.length>520||/^[/\\]{2}/.test(value))return;
  const absolute=isAbsolute(value);
  // A single conventional ./ (or Windows .\\) prefix is equivalent to
  // a relative path. Internal or repeated dot/empty components still fail.
  const relativeValue=!absolute&&(value.startsWith('./')||value.startsWith('.\\'))?value.slice(2):value;
  const parts=(absolute?value.slice(parse(value).root.length):relativeValue).split(/[/\\]/);
  if(directory&&parts.at(-1)==='')parts.pop();
  if(!parts.length||parts.some(p=>!publicName(p)||privateDirectory.test(p)))return;
  let name:string;
  if(absolute){
    const raw=resolve(value);
    if(!contains(ref.root,raw))return;
    name=relative(ref.root,raw).split(sep).join('/');
  }else{name=parts.join('/');}
  if(!name)return directory?'':undefined;
  return assetPath(name)?name:undefined;
}
export const sameAssetPath=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export function checkedAssetRelative(ref:ReferenceFolder,value:string,directory=false){
  const path=assetRelative(ref,value,directory);
  if(path===undefined)throw new Fault('bad_args',false,'Use a relative path (or its exact absolute equivalent) inside the authorized material directory. For the root, omit directory or use ".". Parent, sibling, private and aliased paths are not allowed.');
  return path;
}

// Only an actual successful authorization receipt within the current task is
// accepted. Conversation text, previous tasks, or arguments cannot add a grant.
export function reviewedAssetGrant(request:string,task:string,root:string,identity:string){
  return digest(JSON.stringify([request,task,root,identity,'task-assets-reviewed-v1']));
}
export function approvedTaskAssets(fixed:ReferenceFolder|undefined,request:AssetRequest|undefined,ctx:Invocation):ReferenceFolder|undefined{
  if(fixed)return fixed;
  if(!request)return;
  const result=ctx.latest('external_assets_authorize',value=>{
    return object(value)&&value.authorized===true&&value.request===request.grant&&value.task===ctx.task;
  });
  if(!object(result)||typeof result.root!=='string'||typeof result.folder!=='string'||
      typeof result.identity!=='string'||typeof result.grant!=='string')return;
  const root=safeAssetDirectory(result.root);
  if(!root||root!==result.root||basename(root)!==result.folder||
      contains(request.project,root)||contains(root,request.project)||
      result.grant!==reviewedAssetGrant(request.grant,ctx.task,root,result.identity))return;
  return {root,folder:result.folder,identity:result.identity,grant:result.grant};
}
export function requireTaskAssets(fixed:ReferenceFolder|undefined,request:AssetRequest|undefined,ctx:Invocation){
  const ref=approvedTaskAssets(fixed,request,ctx);
  if(!ref)throw new Fault('not_ready',false,'No external material directory is approved for this task. Request external_assets_authorize first; if the user denied it, do not request again and continue independent project work.');
  return ref;
}

export function requestMaterialAccess(request:AssetRequest):EffectTool{
  function planned(args:Dict,ctx:Invocation){
    ctx.assertCurrent();
    if(approvedTaskAssets(undefined,request,ctx))
      throw new Fault('not_ready',false,'A material directory is already authorized for this task; use external_assets, not a second authorization request.');
    const supplied=args.path;
    const root=safeAssetDirectory(typeof supplied==='string'?supplied:request.candidate??'');
    if(!root||contains(request.project,root)||contains(root,request.project))
      throw new Fault('bad_args',false,'Request an exact public absolute material directory outside this project, not a drive root, home directory, system, private, link or parent path.');
    if(request.candidate&&relative(request.candidate,root)!=='')
      throw new Fault('bad_args',false,'The user supplied an exact material directory. Omit path or use that same path; do not ask for a different directory.');
    const target=root.length<=256?root:basename(root);
    // These details are presented on the existing structured approval UI. No
    // filesystem stat, enumeration, byte read or existence test happened yet.
    return {root,target,details:{folder:target,assetRequest:request.grant,readOnly:true,
      request:{directory:root,scope:'read-only image materials, current task only'}}};
  }
  return {
    name:'external_assets_authorize',version:'1',access:'external',
    description:request.candidate?'Bind the exact material directory named by the user for this task. Omit path. Then use external_assets and texture_import.':
      'Bind an exact external material directory for this task. Provide the absolute public path from the task or tool output. The editor handles approval. Then use external_assets and texture_import.',
    tags:zh['agent.assetAccessTags'].split(' '),
    input:shape({path:str(520,'Absolute material directory. Omit when the user has already supplied a directory.')},request.candidate?[]:['path']),
    preview(args,ctx){const {target,details}=planned(args,ctx);return {target,details};},
    async run(args,ctx){
      const {root,target,details}=planned(args,ctx);
      check(ctx.reviewed?.target===target&&canonical(ctx.reviewed.details)===canonical(details),'denied');
      let ref:ReferenceFolder;
      try{ref=await referenceFolder(root,request.project);}
      catch{ctx.assertCurrent();throw new Fault('not_ready',false,'The approved directory is missing, inaccessible, a link, or not an independent public folder. No contents were read. Ask the user to correct the directory.');}
      ctx.assertCurrent();
      const grant=reviewedAssetGrant(request.grant,ctx.task,ref.root,ref.identity);
      return {authorized:true,readOnly:true,folder:ref.folder,root:ref.root,identity:ref.identity,request:request.grant,task:ctx.task,grant};
    },
  };
}

export async function taskAssetFolder(goal:string,project:string):Promise<ReferenceFolder|undefined> {
  const candidates=assetDirectoryCandidates(goal);
  if(candidates.length!==1)return;
  const root=safeAssetDirectory(candidates[0]!);
  if(!root)return;
  try{
    noSecrets(root);
    const ref=await referenceFolder(root,project);
    // Stable for resuming the same task, and incorporated in its host binding.
    return {...ref,grant:digest(JSON.stringify([ref.root,ref.identity,'task-assets']))};
  }catch{return;}
}
async function current(ref:ReferenceFolder,ctx:Invocation) {
  ctx.assertCurrent();
  const st=await lstat(ref.root,{bigint:true});
  check(st.isDirectory()&&!st.isSymbolicLink()&&!relative(ref.root,await realpath(ref.root))&&
    [st.dev,st.ino,st.birthtimeNs].join('/')===ref.identity,'scope_changed');
  ctx.assertCurrent();
}
async function identity(file:string,metadata=false) {
  const st=await lstat(file,{bigint:true});
  check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1n&&(metadata||st.size<=BigInt(maxBytes))&&
    !relative(file,await realpath(file)),'denied');
  return st;
}
const stamp=(st:Awaited<ReturnType<typeof identity>>)=>[st.dev,st.ino,st.birthtimeNs,st.size,st.mtimeNs,st.ctimeNs].join('/');

// For a single explicitly requested authorized file beyond the decode/import
// ceiling, report its verified size without opening or reading its contents.
export async function oversizedTaskAsset(ref:ReferenceFolder,path:string,ctx:Invocation,formats:readonly string[]){
  path=checkedAssetRelative(ref,path);
  const kind=assetKind(path,formats);check(kind,'wrong_resource');noSecrets(path);
  await current(ref,ctx);
  const file=await projectFile(ref.root,path),st=await identity(file,true);
  await current(ref,ctx);
  if(st.size>BigInt(maxBytes))return {path,extension:'.'+kind,bytes:Number(st.size),importable:false as const};
}
export async function readTaskAsset(ref:ReferenceFolder,path:string,ctx:Invocation,formats:readonly string[]) {
  path=checkedAssetRelative(ref,path);
  const kind=assetKind(path,formats);
  check(kind,'wrong_resource');
  noSecrets(path);
  await current(ref,ctx);
  const file=await projectFile(ref.root,path);
  const expected=stamp(await identity(file));
  const handle=await open(file,'r');
  try{
    const before=await handle.stat({bigint:true});
    check(before.nlink===1n&&stamp(before)===expected,'conflict');
    const bytes=Buffer.alloc(Number(before.size));
    const {bytesRead}=await handle.read(bytes,0,bytes.length,0);
    check(bytesRead===bytes.length&&stamp(await handle.stat({bigint:true}))===expected&&
      stamp(await identity(file))===expected,'conflict');
    await current(ref,ctx);
    return {bytes,path,name:basename(path),extension:'.'+kind,hash:digest(bytes)};
  }finally{await handle.close();}
}

export async function listTaskAssets(ref:ReferenceFolder,options:{directory?:string;offset?:number;snapshot?:string},ctx:Invocation,formats:readonly string[]) {
  await current(ref,ctx);
  const directory=checkedAssetRelative(ref,options.directory??'',true);
  noSecrets(directory);
  if(options.offset && !options.snapshot){
    const page=ctx.latest('external_assets',row=>object(row) && row.directory===directory &&
      row.folder===ref.folder && Array.isArray(row.entries) && typeof row.snapshot==='string');
    const snapshot=object(page)&&typeof page.snapshot==='string'?page.snapshot:undefined;
    // Only suggest a read. A supplied snapshot will still be checked against a
    // fresh scan before any page is returned, even for a repaired request.
    throw new Fault('missing_snapshot',false,snapshot
      ? 'A nonzero offset requires the same directory snapshot. Use the suggested external_assets input. No new approval is needed.'
      : 'List this directory without offset first. Then use next as offset and copy snapshot from that page.',
      undefined,{tool:'external_assets',input:{action:'list',...(directory?{directory}:{}),
        ...(snapshot?{offset:options.offset,snapshot}:{})}});
  }
  const target=directory?await projectFile(ref.root,directory):ref.root;
  await checkEntry(target,true);
  const rows:{path:string;kind:string;bytes?:number}[]=[];
  let visited=0,limited=false,unavailable=false;
  const stream=await opendir(target);
  for await(const entry of stream){
    ctx.assertCurrent();
    if(++visited>6000){limited=true;break;}
    const path=(directory?directory+'/':'')+entry.name;
    if(!assetPath(path)||entry.isSymbolicLink())continue;
    try{
      noSecrets(path);
      const file=await projectFile(ref.root,path);
      if(entry.isDirectory()){
        await checkEntry(file,true);
        rows.push({path,kind:'folder'});
      }else if(entry.isFile()){
        const kind=assetKind(path,formats);
        if(!kind)continue;
        const st=await identity(file);
        rows.push({path,kind,bytes:Number(st.size)});
      }
    }catch{ctx.assertCurrent();unavailable=true;}
  }
  await current(ref,ctx);
  rows.sort((a,b)=>Number(a.kind==='folder')-Number(b.kind==='folder')||(a.path<b.path?-1:a.path>b.path?1:0));
  const snapshot=digest(JSON.stringify([ref.grant,directory,rows])).slice(0,24);
  const offset=options.offset??0;
  // A model sometimes carries the parent listing token into a brand-new
  // subdirectory. Only a receipt from this authorized task can prove that.
  // Never mix later pages or silently accept a stale same-directory token.
  const fresh=!!options.snapshot && options.snapshot!==snapshot && offset===0 &&
    !!ctx.latest('external_assets',row=>object(row)&&row.folder===ref.folder&&
      row.directory!==directory&&Array.isArray(row.entries)&&row.snapshot===options.snapshot);
  check(fresh||!options.snapshot||options.snapshot===snapshot,'conflict');
  check(offset<=rows.length,'bad_args');
  const page=rows.slice(offset,offset+24);
  return {folder:ref.folder,directory,untrusted:true,snapshot,total:rows.length,entries:page,
    ...(fresh?{freshListing:true}:{}),
    next:offset+page.length<rows.length?offset+page.length:null,incomplete:limited||unavailable};
}
