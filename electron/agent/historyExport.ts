import {lstat,open,rename,unlink} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {check,noSecrets} from './core/data';
import type {checkpointDiagnostic} from './core/harness';
import type {RunEvent} from './core/protocol';
import type {Message,Thread} from './protocol';

export interface HistoryRecord extends Message {
  checkpointVersion:number;
  audit?:RunEvent[];
  pending?:ReturnType<typeof checkpointDiagnostic>['pending'];
  media:{attachments:'names-only';resumableInputs:'retained-not-exported'|'not-retained-or-unrecorded';
    visualContext:'retained-not-exported'|'not-retained-or-unrecorded'};
}
export interface HistoryCapture {
  projectId:string;
  capturedAt:number;
  capturedSeq:number;
  threads:Thread[];
  thread?:string;
  count:number;
  records():IterableIterator<HistoryRecord>;
}
type Omission={path:string;reason:'credential'|'media'|'private-protocol'};
const pointer=(p:string,k:string)=>p+'/'+k.replaceAll('~','~0').replaceAll('/','~1');
const credentialKeys=new Set(['apikey','xapikey','accesskey','secret','secretaccesskey','clientsecret','password','authorization','proxyauthorization','cookie','setcookie',
  'accesstoken','refreshtoken','bearertoken','apitoken','authtoken','xauthtoken','authorizationtoken','sessiontoken','clienttoken','idtoken',
  'token','apisecret','privatekey','keyfile','credential','credentials','authheader','grant','assetrequest','fingerprint']);
const hiddenKeys=new Set(['thoughtsignature','reasoningcontent','providerreplay','privatecontinuation','approvaltoken','oskey']);
const binaryKeys=new Set(['nativedata','imagedata','attachmentbytes','imagebytes','filebytes']);
const inlineMedia=/data:(?:image\/[A-Za-z0-9.+-]+|audio\/[A-Za-z0-9.+-]+|video\/[A-Za-z0-9.+-]+|application\/(?:octet-stream|pdf))(?:;[A-Za-z0-9_.=+-]+)*;base64,[A-Za-z0-9+/_=-]+/gi;
const secretURL=/(?:https?|wss?):\/\/[^/\s]+@|[?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|authorization|signature|sig|key|password|credential|auth)=[^&\s]+/i;
const normalized=(k:string)=>k.toLowerCase().replace(/[^a-z0-9]/g,'');
const suspicious=(text:string)=>{
  try{noSecrets(text)}catch{return true;}
  // Terminal output and embedded JSON sometimes carry the same aliases as
  // structured tool arguments. Match a concrete nonempty assignment only.
  for(const found of text.matchAll(/(?:^|[^A-Za-z0-9_])["']?([A-Za-z][A-Za-z0-9_-]{1,63})["']?\s*[:=]\s*["']?[^\s"',;}\]]/g)){
    const label=normalized(found[1]);
    if(credentialKeys.has(label)||hiddenKeys.has(label))return true;
  }
  if(secretURL.test(text))return true;
  for(const token of text.match(/(?:https?|wss?):\/\/[^\s<>"']+/gi)??[]){
    try{
      const url=new URL(token);
      if(url.username||url.password)return true;
      for(const name of url.searchParams.keys()){
        const key=normalized(name);
        if(credentialKeys.has(key)||['key','sig','signature','auth','xamzsignature','xamzcredential'].includes(key))return true;
      }
    }catch{/* Invalid URL is ordinary historical text. */}
  }
  return false;
};
// The original authenticated record is left intact. Only dangerous fields or
// inline media are omitted from the user-selected diagnostic copy, with explicit
// JSON pointer reasons. Ordinary code, IDs, messages and results are not clipped.
function project(value:unknown,path:string,omissions:Omission[],field=''):unknown {
  const mark=(reason:Omission['reason'])=>{
    omissions.push({path,reason});
    return '[omitted:'+reason+']';
  };
  const name=normalized(field);
  if(hiddenKeys.has(name))return mark('private-protocol');
  if(credentialKeys.has(name)&&typeof value!=='boolean'&&value!==null&&value!==undefined)return mark('credential');
  if(binaryKeys.has(name))return mark('media');
  if(typeof value==='string'){
    if(suspicious(value))return mark('credential');
    const text=value.replace(inlineMedia,()=>{omissions.push({path,reason:'media'});return '[omitted:inline-media]';});
    if(['image','picture','preview','dataurl','base64'].includes(name)&&text.length>512&&/^[A-Za-z0-9+/_=-]+$/.test(text))return mark('media');
    return text;
  }
  if(Array.isArray(value)){
    // HTTP header lists and environment key/value pairs need the same
    // protection as JSON objects. The ordinary positional/translation arrays
    // are unchanged unless their label is a known credential field.
    if(value.length===2&&typeof value[0]==='string'){
      const label=normalized(value[0]);
      const reason=credentialKeys.has(label)?'credential':hiddenKeys.has(label)?'private-protocol':undefined;
      if(reason){
        omissions.push({path:pointer(path,'1'),reason});
        return [project(value[0],pointer(path,'0'),omissions),'[omitted:'+reason+']'];
      }
    }
    return value.map((item,i)=>project(item,pointer(path,String(i)),omissions));
  }
  if(value&&typeof value==='object'){
    const entries=Object.entries(value).filter(([,v])=>v!==undefined);
    const row=value as Record<string,unknown>;
    const named=typeof row.name==='string'?normalized(row.name):typeof row.key==='string'?normalized(row.key):'';
    return Object.fromEntries(entries.map(([k,v],i)=>{
      if(k==='value'&&(credentialKeys.has(named)||hiddenKeys.has(named))){
        const reason=credentialKeys.has(named)?'credential':'private-protocol';
        omissions.push({path:pointer(path,k),reason});
        return [k,'[omitted:'+reason+']'];
      }
      if(suspicious(k)){
        const safe='[omitted-key-'+i+']';
        omissions.push({path:pointer(path,safe),reason:'credential'});
        return [safe,'[omitted:credential]'];
      }
      return [k,project(v,pointer(path,k),omissions,k)];
    }));
  }
  return value;
}
export function* historyJson(capture:HistoryCapture):IterableIterator<string> {
  const headerOmissions:Omission[]=[];
  const header=project({
    format:'modlattice.agent.history',formatVersion:1,complete:true,
    project:{id:capture.projectId},scope:capture.thread!==undefined?{type:'thread',thread:capture.thread}:{type:'all'},
    capture:{at:capture.capturedAt,lastSequence:capture.capturedSeq,messageCount:capture.count,source:'authenticated-persisted-checkpoints'},
    threads:capture.threads,
    limitations:[
      'Only last committed checkpoint data are available, never unsaved stream events or private provider continuation.',
      'Input attachments are names only; inline media bytes and retained resume image caches are not exported or recovered.',
      'Recognized credentials, approval authentication material and sensitive fields are omitted and marked by JSON pointer.',
      'This is an unencrypted local diagnostic document. Redaction cannot detect every secret in conversation or project code; review it before sharing.',
      'Missing audit/model/usage data are marked unavailable, not inferred. Tool and model events use the original recorded times.',
      'Calls contain the effective arguments actually retained in the checkpoint; raw pre-normalization values were not retained.',
      'The document is diagnostic only; it cannot restore a task or grant authority.'
    ]
  },'',headerOmissions) as Record<string,unknown>;
  yield JSON.stringify({...header,omissions:headerOmissions},null,2).slice(0,-1)+',\n  "messages": [\n';
  let count=0;
  for(const record of capture.records()){
    const omissions:Omission[]=[];
    const {audit,pending,...message}=record;
    const value=project({...message,audit:audit??null,pending:pending??null,availability:{
      audit:audit===undefined?'not-recorded':'recorded',
      model:message.report.model?'recorded':'not-recorded',
      providerUsage:message.report.metrics.usageReports>0?'recorded':'not-recorded',
      reason:message.report.reason===undefined?'not-recorded-or-not-applicable':'recorded',approvalAuthentication:'not-exported'
    }},'',omissions) as Record<string,unknown>;
    yield (count?',\n':'')+JSON.stringify({...value,omissions});
    count++;
  }
  check(count===capture.count,'corrupt');
  yield '\n  ]\n}\n';
}

// Only a native dialog-selected outside-project destination is passed by the
// host. Use an exclusive temporary file and publish only the complete UTF-8
// JSON atomically, replacing an existing regular file without leaving a partial
// export.
export async function writeHistoryFile(file:string,capture:HistoryCapture,current:()=>void,verifyDestination:()=>Promise<void>) {
  const temp=join(dirname(file),'.lattice-history-'+randomUUID()+'.tmp');
  current();
  const handle=await open(temp,'wx',0o600);
  try{
    try{
      for(const chunk of historyJson(capture)){
        current();
        await handle.writeFile(chunk,'utf8');
      }
      await handle.sync();
    }finally{await handle.close();}
    await verifyDestination();
    current();
    const existing=await lstat(file).catch(error=>{
      if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;
      throw error;
    });
    check(!existing||existing.isFile(),'denied');
    await rename(temp,file);
  }finally{await unlink(temp).catch(()=>{});}
  return capture.count;
}
