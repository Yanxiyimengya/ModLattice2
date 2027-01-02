import {spawn} from 'node:child_process';
import {zh} from '../../i18n/agent';
import {access,open,realpath,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {delimiter,dirname,isAbsolute,join,relative,sep} from 'node:path';
import {projectPath} from '../content';
import {Fault,alive,canonical,check,clean,deadline,digest,fail,object,record,safeResult,type Dict} from '../node/data';
import type {EffectTool,Invocation,Tool} from '../core/protocol';
import {choice,int,shape,str} from '../core/schema';
import type {RunWork} from '../activity';
import {checkedText} from './text';

const runner=join(__dirname,'runner.js');
async function nodeExecutable(root:string) {
  const win=process.platform==='win32';
  const dirs=(process.env.PATH??'').split(delimiter).map(d=>d.replace(/^"|"$/g,'')).filter(isAbsolute);
  const project=await realpath(root);
  for (const dir of dirs) {
    try {
      const file=await realpath(join(dir,win?'node.exe':'node'));
      const rel=relative(project,file);
      if (!(isAbsolute(rel)||rel.startsWith('..'+sep))) continue;
      await access(file,constants.X_OK);
      const st=await stat(file,{bigint:true});
      if (st.isFile()) return {file,identity:digest([file,st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join('|'))};
    } catch { /* Try the next absolute PATH entry. Never search the project. */ }
  }
  return fail('not_ready');
}

function execute(file:string,args:string[],stdin:string,ms:number,signal:AbortSignal,cwd?:string) {
  alive(signal);
  const started=Date.now();
  return new Promise<{exitCode:number|null;stdout:string;stderr:string;truncated:boolean;timedOut:boolean;durationMs:number}>(resolve=>{
    const env:NodeJS.ProcessEnv={};
    if (process.platform==='win32') env.SystemRoot=process.env.SystemRoot;
    const child=spawn(file,args,{shell:false,cwd:cwd??dirname(runner),windowsHide:true,env:cwd?process.env:env,stdio:'pipe'});
    let timedOut=false,truncated=false;
    const stop=()=>{if (child.exitCode===null) child.kill('SIGKILL');};
    const timer=setTimeout(()=>{timedOut=true;stop();},ms);
    signal.addEventListener('abort',stop,{once:true});
    const capture=(stream:NodeJS.ReadableStream,max:number)=>{
      let result='';
      stream.setEncoding('utf8');
      stream.on('data',(chunk:string)=>{
        result+=chunk;
        if (result.length>max) {truncated=true;result=result.slice(0,max);if(!cwd)stop();}
      });
      return ()=>clean(result).replace(/\x1b\[[0-9;]*m/g,'');
    };
    const out=capture(child.stdout,16384),err=capture(child.stderr,2400);
    let failed=false;
    child.once('error',()=>{failed=true;});
    child.stdin.on('error',()=>{}); // cancellation can close the pipe first
    child.once('close',exitCode=>{
      clearTimeout(timer);
      signal.removeEventListener('abort',stop);
      resolve({exitCode,stdout:out(),stderr:failed?'Failed to start local command':err(),
        truncated,timedOut,durationMs:Date.now()-started});
    });
    child.stdin.end(stdin);
  });
}

interface CommandContext {
  session: {id: string; project: {path: string}};
  service: {agentIndex(id: string): Promise<{entries: readonly {path: string; folder: boolean}[];resolve?(key:string):string}>};
  files: {source(path: string, context: Invocation): Promise<{text: string; revision: number; dirty: boolean}>};
  work?: Pick<RunWork,'terminal'>;
}

export function commandTool(projectText:(path:string)=>boolean, imageHint:string,
  s:CommandContext, checker?:Tool, localRoot?:string):EffectTool {
  const win=process.platform==='win32';
  const shell=win?'PowerShell':'sh';
  async function plan(input:Dict,ctx:Invocation) {
    const command=String(input.command),args=(input.args??[]) as string[];
    const ms=Number(input.timeoutMs??10000);
    const files:Record<string,string>=Object.create(null);
    const inputs:Dict[]=[];
    const base:Dict={command,args,timeoutMs:ms,...(input.background?{background:true}:{})};
    // localRoot is supplied only by the desktop host for its full-access actor.
    // Never infer native execution from a model field or a failed sandbox run.
    const local=localRoot && ctx.identity?.actor==='editor';
    if(command==='shell'){
      check(local && localRoot,'denied');
      check(typeof input.script==='string' && input.script.trim() && !args.length && !input.inputs && !input.background,'bad_args');
      const file=win?join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'):'/bin/sh';
      const argv=win?['-NoProfile','-NonInteractive','-Command','[Console]::OutputEncoding=[Text.Encoding]::UTF8;'+input.script]:['-c',input.script];
      return {details:{...base,script:input.script,shell,cwd:localRoot},file,argv,stdin:''};
    }
    const v=await s.service.agentIndex(s.session.id);
    ctx.assertCurrent();
    async function read(key:string) {
      if(isAbsolute(key)){
        if(!local)throw new Fault('input_type',false,'Use indexed project paths. Absolute file inputs require full access.');
        const handle=await open(key,'r').catch(error=>{
          if(error.code==='ENOENT')throw new Fault('not_found',false,'Absolute input not found. Verify the file path before retrying.');
          throw new Fault('input_type',false,'Cannot open this file with the current OS account. Check the path and file permissions.');
        });
        try{
          const st=await handle.stat();
          check(st.isFile(),'input_type');
          check(st.size<=2*1024*1024,'too_large');
          const bytes=await handle.readFile();
          ctx.assertCurrent();
          const text=bytes.toString('utf8');
          const binary=text.includes('\0')||!bytes.equals(Buffer.from(text));
          inputs.push({path:key,hash:digest(bytes),encoding:binary?'base64':'utf8'});
          return binary?bytes.toString('base64'):text;
        }finally{await handle.close();}
      }
      const path=v.resolve?.(key)??key;
      check(projectPath(path),'bad_args');
      if (/\.(?:png|tga|jpe?g|webp|gif)$/i.test(path))
        throw new Fault('input_type',false,'inputs['+inputs.length+'] is an image. Supply indexed text paths only.'+imageHint);
      check(projectText(path),'input_type');
      check(v.entries.some(e=>!e.folder && e.path===path),'not_found');
      const {text,revision,dirty}=await s.files.source(path,ctx);
      inputs.push({path,revision,dirty,hash:digest(text),...(key!==path?{key}:{})});
      return text;
    }
    if(input.background) check(s.work&&command==='node','unsupported');
    if (command==='tsc') {
      check(checker?.access==='read' && args.length===1 && args[0]==='--noEmit' &&
        !input.script && !input.inputs,'bad_args');
      return {details:base};
    }
    check(command==='node','denied');
    const {file,identity}=await nodeExecutable(s.session.project.path);
    base.runtime=identity;
    if (!input.script && !input.inputs && args.length===1 && args[0]==='--version')
      return {details:base,file,argv:['--version'],stdin:''};
    if (!input.script && !input.inputs && args[0]==='--check') {
      check(args.length===2 && /\.[cm]?js$/.test(args[1]),'bad_args');
      const source=await read(args[1]);
      return {details:{...base,inputs},file,argv:['--input-type='+(args[1].endsWith('.cjs')?'commonjs':'module'),'--check'],stdin:source};
    }
    let source:string,guestArgs=args;
    if (typeof input.script==='string') source=input.script;
    else if (args[0]==='-e' && args[1]) {source=args[1];guestArgs=args.slice(2);}
    else {
      check(args[0] && /\.[cm]?js$/.test(args[0]),'unsupported');
      source=await read(args[0]);
      guestArgs=args.slice(1);
    }
    check(source.trim(),'bad_args');
    const scriptBytes=Buffer.byteLength(source,'utf8');
    if(scriptBytes>14000)throw new Fault('too_large',false,'Node script is '+scriptBytes+' UTF-8 bytes. Maximum 14000 bytes. Use inputs for indexed text files.');
    for (const path of new Set((input.inputs??[]) as string[])) {
      files[path]=await read(path);
      check(Buffer.byteLength(JSON.stringify(files))<=2*1024*1024,'too_large');
    }
    const details:Dict={...base,args:guestArgs,script:source,inputs,isolation:'quickjs'};
    const argv=['--max-old-space-size=128','--permission','--allow-fs-read='+dirname(runner),
      '--allow-fs-read='+join(__dirname,'../../../node_modules'),runner];
    return {details,file,argv,stdin:JSON.stringify({source,files,args:guestArgs})};
  }
  return {
    name:'run_command',access:'command',version:localRoot?'4-full':'4',tags:zh['agent.commandTags'].split(' '),
    description:'node: args ["--version"], ["--check","path.js"], ["path.js"] or script. Isolated JS with files[path] and require("fs") on indexed text inputs, staged outputs only. background:true returns a job. tsc: args ["--noEmit"].'+
      (localRoot?' Also accepts absolute file inputs (UTF8 or binary as base64). command "shell" with script only runs native '+shell+' in the project directory with real filesystem access. Check results before repeating writes.':''),
    input:shape({command:localRoot?choice('node','tsc','shell'):choice('node','tsc'),args:{type:'array',minItems:0,maxItems:24,items:str(14000)},
      background:{type:'boolean'},script:str(14000,'Node source, up to 14000 UTF-8 bytes including non-ASCII characters.'),inputs:{type:'array',minItems:1,maxItems:24,items:str(localRoot?2048:260)},timeoutMs:int(100,20000)},['command']),
    async preview(input,ctx) {
      return {target:String(input.command),details:(await plan(input,ctx)).details};
    },
    async run(input,ctx):Promise<Dict> {
      const {details,file,argv,stdin}=await plan(input,ctx);
      check(ctx.reviewed?.target===input.command && canonical(details)===canonical(ctx.reviewed.details),'conflict');
      ctx.assertCurrent();
      const run=async(signal:AbortSignal):Promise<Dict>=>{
        if (!file || !argv || stdin===undefined) {
          check(input.command==='tsc' && checker?.access==='read','denied');
          const start=Date.now(),audit=await deadline(signal,Number(details.timeoutMs),async signal=>
            checker.run({},{...ctx,signal,assertCurrent:()=>{alive(signal);ctx.assertCurrent();}}));
          check(object(audit),'invalid_resource');
          return {...audit,exitCode:audit.verified?0:1,durationMs:Date.now()-start,compiler:'project SDK'};
        }
        const result=await execute(file,argv,stdin,Number(details.timeoutMs),signal,input.command==='shell'?localRoot:undefined);
        alive(signal);
        const base={...result,verified:result.exitCode===0 && !result.timedOut && !result.truncated};
        if (input.command==='shell'||!details.script || !base.verified) return base;
        const parsed=record(result.stdout,16384);
        check(typeof parsed.stdout==='string' && typeof parsed.stderr==='string' && object(parsed.output),'output_rejected');
        const output=Object.entries(parsed.output).map(([path,text])=>{
          check(Array.isArray(details.inputs) && details.inputs.some(x=>object(x) && (x.key??x.path)===path) &&
            typeof text==='string','output_rejected');
          return {path,text:checkedText(text)};
        });
        return safeResult({...base,stdout:clean(parsed.stdout),stderr:clean(parsed.stderr),truncated:!!parsed.truncated,verified:!parsed.truncated,output,
          saved:false}) as Dict;
      };
      const title=input.command==='shell'?shell:details.script?'node JS': [input.command,...(details.args as string[])].join(' ');
      return s.work?s.work.terminal(title,input.background===true,ctx,run):run(ctx.signal);
    }
  };
}
