import {posix,join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {findNodeAtLocation,parseTree,type ParseError} from 'jsonc-parser';
import {projectPath,textLimit} from '../content';
import {alive,bytes,check,codeOf,digest,Fault,safeKey,type Dict,type Json} from '../node/data';
import {choice,int,str} from '../core/schema';
import type {Invocation} from '../core/protocol';
import {excerpt,prefix} from './text';
import {compile,positions,type Batch} from './matches';

export const paging={offset:int(0,30000),snapshot:str(24)};
export const filters={
  directory:str(256,'Exact directory relative to root. Omit for root.'),
  include:str(180,'Glob from directory, or basename at any depth. E.g. **/*.{ts,js}'),
  exclude:str(180,'Glob to skip. Use **/generated/** to exclude a folder.'),
};
export const listInput={...paging,...filters,query:str(120),tree:{type:'boolean' as const},depth:int(1,20)};
export const lineInput={startLine:int(1,textLimit+1),endLine:int(1,textLimit+1),pointer:str(320)};
const stride=textLimit+1;
export const searchInput={...filters,query:str(300),path:str(120,'Optional path substring'),
  regex:{type:'boolean' as const},caseSensitive:{type:'boolean' as const},context:int(0,4),
  mode:choice('lines','files','count'),limit:int(1,60),snapshot:str(24),offset:int(0,30001*stride+30001)};
function pattern(input:Json|undefined) {
  if (!input) return;
  const g=String(input);
  // Restrict expansion costs before calling the platform's glob matcher.
  check(!g.startsWith('/') && !g.includes('..') && !/[():\\!\x00-\x1f]/.test(g) &&
    (g.match(/\*/g)?.length??0)<=8 && !g.includes('***') &&
    (!/[{}]/.test(g) || /^[^{}]*\{[\w.-]+(?:,[\w.-]+){1,7}\}[^{}]*$/.test(g)),'bad_args');
  return (name:string)=>posix.matchesGlob(g.includes('/')?name:posix.basename(name),g);
}
export function scopeFilter(input:Dict) {
  const dir=String(input.directory??'').replace(/\/$/,'');
  check(!input.directory || dir && projectPath(dir),'denied');
  const root=dir?dir+'/':'',include=pattern(input.include),exclude=pattern(input.exclude);
  return {root,accept:(p:string)=>p.startsWith(root) && (!include||include(p.slice(root.length))) && !exclude?.(p.slice(root.length))};
}

export function listing(files:string[],stamp:string,input:Dict,projectText:(path:string)=>boolean,folders:string[]=[]):Dict {
  const {root,accept}=scopeFilter(input),q=String(input.query??'').toLowerCase();
  const paths=files.filter(p=>accept(p)&&p.toLowerCase().includes(q));
  const entries=new Map<string,number>();
  const depth=Number(input.depth??(input.tree?1:20));
  // The editor library also contains explicitly created, empty folders.
  if (input.tree && !input.include && !input.exclude) for (const dir of folders) {
    if (dir!==root && dir.startsWith(root) && dir.slice(root.length,-1).split('/').length<=depth &&
        dir.toLowerCase().includes(q)) entries.set(dir,0);
  }
  let total=0,text=0;
  for (const p of paths) {
    const segments=p.slice(root.length).split('/');
    if (!input.tree && segments.length>depth) continue;
    total++;
    if (projectText(p)) text++;
    if (input.tree) {
      let folder=root;
      for (const segment of segments.slice(0,Math.min(depth,segments.length-1))) {
        folder+=segment+'/';
        entries.set(folder,(entries.get(folder)??0)+1);
      }
    }
    if (segments.length<=depth) entries.set(p,0);
  }
  const offset=Number(input.offset??0);
  check(offset<=entries.size,'bad_args');
  const result:string[]=[],counts:number[]=[];
  for (const [name,n] of [...entries].slice(offset,offset+30)) {
    if (bytes(JSON.stringify([...result,name]))>3200) break;
    result.push(name);
    counts.push(n);
  }
  const end=offset+result.length;
  return {paths:result,...(input.tree?{descendants:counts}:{}),snapshot:stamp,count:entries.size,
    matchingFiles:{total,text,assets:total-text},next:end<entries.size?end:null};
}

export function readRange(text:string,input:Dict):Dict {
  const {startLine,endLine,pointer,offset,query,length}=input;
  if (pointer!==undefined) {
    check(!startLine&&!endLine&&!query&&typeof pointer==='string'&&pointer.startsWith('/')&&!/~(?![01])/.test(pointer),'bad_args');
    const keys=pointer.slice(1).split('/').map(s=>s.replace(/~1/g,'/').replace(/~0/g,'~'));
    check(keys.every(safeKey)&&keys.length<=32,'bad_args');
    const errors:ParseError[]=[];
    const tree=parseTree(text,errors,{allowTrailingComma:true});
    check(tree&&!errors.length,'invalid_json');
    let node=tree;
    for (const key of keys) {
      const part=node.type==='array' && /^(0|[1-9]\d*)$/.test(key)?Number(key):key;
      const next=findNodeAtLocation(node,[part]);
      check(next,'not_found');
      node=next;
    }
    return {pointer,sourceOffset:node.offset,sourceLength:text.length,
      ...excerpt(text.slice(node.offset,node.offset+node.length),Number(offset??0),undefined,3000,length===undefined?undefined:Number(length))};
  }
  if (!startLine&&!endLine) return excerpt(text,Number(offset??0),query as string|undefined,3000,length===undefined?undefined:Number(length));
  if(query||offset||length!==undefined)throw new Fault('bad_args',false,'Line ranges use startLine/endLine alone. For bounded character reads use offset and optional length, or follow next after a partial line.');
  const first=Number(startLine??1),last=Number(endLine??first+99);
  if(last<first)throw new Fault('bad_args',false,'endLine must be greater than or equal to startLine.');
  const lineCount=(text.match(/\n/g)?.length??0)+1;
  if(first>lineCount)throw new Fault('bad_args',false,'startLine '+first+' is outside the current '+lineCount+'-line source. Use a valid 1-based line range or the returned next offset.');
  let from=0;
  for (let i=1;i<first;i++) {
    from=text.indexOf('\n',from)+1;
    check(from,'bad_args');
  }
  let end=from;
  for (let i=first;i<=last;i++) {
    const nl=text.indexOf('\n',end);
    end=nl<0?text.length:nl+1;
    if (nl<0||end-from>8000) break;
  }
  const value=prefix(text.slice(from,end),7200,v=>bytes(JSON.stringify(v)));
  const next=from+value.length;
  const line=first+(value.match(/\n/g)?.length??0);
  return {startLine:first,endLine:line-(value.endsWith('\n')?1:0),lineCount,text:value,offset:from,length:text.length,
    next:next<text.length?next:null,nextLine:next<text.length&&value.endsWith('\n')?line:null,partialLine:next<text.length&&!value.endsWith('\n')};
}

// RegExp with user patterns never runs on the Electron event loop. Terminate
// even pathological expressions without blocking host cancellation or IPC.
function scanner(input:Dict,signal:AbortSignal) {
  const config={query:String(input.query),regex:!!input.regex,caseSensitive:input.caseSensitive!==false};
  let re:RegExp;
  try {re=compile(config);} catch {throw new Fault('bad_args',false,'Invalid regular expression. Check syntax or use regex:false.');}
  const worker=config.regex?new Worker(join(__dirname,'matches.js'),{workerData:{type:'agent-regexp',...config},
    resourceLimits:{maxOldGenerationSizeMb:48,stackSizeMb:2}}):undefined;
  let failed=false;
  worker?.on('error',()=>{failed=true;});
  return {
    close:()=>{if(worker) void worker.terminate();},
    scan(text:string,start:number,limit:number):Promise<Batch>|Batch {
      if (!worker) return positions(re,text,start,limit);
      check(!failed,'tool_error');
      alive(signal);
      return new Promise<Batch>((resolve,reject)=>{
        const timer=setTimeout(()=>end(new Fault('bad_args',false,'Regex exceeded the time budget. Narrow the pattern.')),850);
        function end(error?:Error,result?:Batch) {
          clearTimeout(timer);
          signal.removeEventListener('abort',abort);
          worker!.off('message',message).off('error',errorEvent);
          if (error) reject(error); else resolve(result!);
        }
        const abort=()=>end(new Fault('interrupted')),message=(r:Batch)=>end(undefined,r),errorEvent=()=>end(new Fault('tool_error'));
        signal.addEventListener('abort',abort,{once:true});
        worker.once('message',message).once('error',errorEvent);
        worker.postMessage({text,start,limit});
      });
    }
  };
}

function hit(text:string,at:number,length:number,begin:number,line:number,context:number) {
  let left=begin,right=text.indexOf('\n',at);
  for (let i=0;i<context;i++) {
    left=left>1?text.lastIndexOf('\n',left-2)+1:0;
    if (right>=0) right=text.indexOf('\n',right+1);
  }
  left=Math.max(left,at-(context?450:105));
  right=Math.min(right<0?text.length:right,at+(context?580:225));
  if (/[\udc00-\udfff]/.test(text[left]??'')) left--;
  if (/[\ud800-\udbff]/.test(text[right-1]??'')) right++;
  return {offset:at,sourceOffset:left,line,column:at-begin+1,highlight:at-left,matchLength:length,
    text:text.slice(left,right),clipped:left>0&&text[left-1]!=='\n'||right<text.length&&text[right]!=='\n'};
}

export interface SearchView {
  paths:string[];
  stamp:string;
  read:(p:string)=>Promise<{text:string;revision:number;dirty:boolean}>;
  verify:()=>Promise<void>;
  resourceId?:(path:string)=>string|undefined;
}
export async function search(view:SearchView,input:Dict,ctx:Invocation):Promise<Dict> {
  const scope=scopeFilter(input),q=String(input.path??'').toLowerCase();
  const paths=view.paths.filter(p=>scope.accept(p)&&p.toLowerCase().includes(q));
  const mode=String(input.mode??'lines'),limit=Number(input.limit??18);
  const matches:Dict[]=[];
  // The existing numeric next/offset contract also carries a position inside a file.
  const raw=Number(input.offset??0);
  let i=raw<=30000?raw:Math.floor((raw-30001)/stride);
  let start=raw<=30000?0:(raw-30001)%stride;
  check(i<=paths.length,'bad_args');
  const {offset,snapshot,...scopeArgs}=input;
  const stamp=digest(view.stamp+JSON.stringify(Object.entries(scopeArgs).sort())).slice(0,24);
  check(snapshot===undefined || snapshot===stamp || raw<=30000&&snapshot===view.stamp,'conflict');
  check(raw<=30000||snapshot===stamp,'bad_args');
  let skipped=0,scanned=0,volume=0,size=0,occurrences=0,lines=0;
  const reader=scanner(input,ctx.signal);
  try {
    outer:while (i<paths.length && scanned<80 && volume<4*textLimit) {
      ctx.assertCurrent();
      const path=paths[i];
      let doc;
      try {doc=await view.read(path);}
      catch (e) {
        ctx.assertCurrent();
        if (codeOf(e)==='scope_changed') throw e;
        skipped++;scanned++;i++;start=0;
        continue;
      }
      const {text,revision,dirty}=doc;
      check(start<=text.length&&!/[\udc00-\udfff]/.test(text[start]??''),'bad_args');
      scanned++;
      volume+=bytes(text);
      const batch=await reader.scan(text,start,mode==='count'?0:mode==='files'?1:limit-matches.length+1);
      const resourceId=view.resourceId?.(path);
      const base={path,revision,dirty,...(resourceId?{resourceId}:{}),
        ...(mode==='count'?{}:{hash:digest(text),length:text.length})};
      // Offsets are sorted. Count line breaks only once per file, even on a dense page.
      let line=1,begin=0,nl=text.indexOf('\n');
      const rows=mode==='count'?batch.occurrences?[{...base,count:batch.occurrences,lines:batch.lines}]:[]:
        batch.offsets.map((at,index)=>{
          while (nl>=0&&nl<at) {line++;begin=nl+1;nl=text.indexOf('\n',begin);}
          return {...base,...hit(text,at,batch.lengths[index],begin,line,Number(input.context??0))};
        });
      for (const [j,row] of rows.entries()) {
        const charge=bytes(JSON.stringify(row));
        if (matches.length && (size+charge>10500||matches.length>=limit)) {
          start=mode==='lines'?batch.offsets[j]:0;
          break outer;
        }
        size+=charge;
        matches.push(row);
        if (mode==='count') {occurrences+=batch.occurrences;lines+=batch.lines;}
      }
      start=0;i++;
    }
    await view.verify();
    ctx.assertCurrent();
    return {mode,matches,snapshot:stamp,sourceSnapshot:view.stamp,scanned,skipped,incomplete:skipped>0,
      ...(mode==='count'?{occurrences,lines,files:matches.length}:{}),
      next:i>=paths.length?null:start?30001+i*stride+start:i};
  } finally {reader.close();}
}
