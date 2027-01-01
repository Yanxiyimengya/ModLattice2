import {spawn} from 'node:child_process';
import {serviceBytes} from './channel';
import {existsSync,statSync} from 'node:fs';
import {homedir} from 'node:os';
import {delimiter,dirname,isAbsolute,join} from 'node:path';
import {check,Fault} from '../node/data';
import {Lines} from './channel';
import type {ServerConfig} from './config';

function executable(name:string){
  const windows=process.platform==='win32';
  const roots=isAbsolute(name)?['']:(process.env.PATH??'').split(delimiter).filter(isAbsolute);
  for(const dir of roots){
    const file=dir?join(dir,name):name;
    const full=windows&&!/\.exe$/i.test(file)?file+'.exe':file;
    if(existsSync(full)&&statSync(full).isFile())return full;
  }
  throw new Fault('not_found');
}

export function launchSpec(cfg:ServerConfig){
  let command=cfg.command!;
  const args=[...cfg.args!];
  // Resolve the npm shims to their JS entrypoints. Never interpolate cmd.exe,
  // shell metacharacters, paths or user arguments into one command line.
  if(process.platform==='win32'&&/^(?:npm|npx)(?:\.cmd)?$/i.test(command)){
    const node=executable('node');
    const script=join(dirname(node),'node_modules','npm','bin',command.slice(0,3).toLowerCase()+'-cli.js');
    check(existsSync(script),'not_found');
    command=node;
    args.unshift(script);
  }
  const file=executable(command);
  const cwd=cfg.cwd??homedir();
  check(existsSync(cwd)&&statSync(cwd).isDirectory(),'not_found');
  const env:NodeJS.ProcessEnv={};
  for(const key of ['PATH','HOME','USER','USERPROFILE','USERNAME','APPDATA','LOCALAPPDATA','TEMP','TMP','TMPDIR',
    'SystemRoot','ComSpec','PATHEXT','ProgramFiles','ProgramFiles(x86)','LANG','LC_ALL','HOMEDRIVE','HOMEPATH']){
    if(process.env[key]!==undefined&&!Object.keys(cfg.env).some(k=>k.toLowerCase()===key.toLowerCase()))env[key]=process.env[key];
  }
  return {file,args,cwd,env:{...env,...cfg.env}};
}
export function stdio(spec:ReturnType<typeof launchSpec>){
  const child=spawn(spec.file,spec.args,{env:spec.env,cwd:spec.cwd,stdio:'pipe',shell:false,windowsHide:true});
  child.stderr.resume();
  const channel=new Lines(child.stdout,child.stdin,()=>{
    const stop=setTimeout(()=>{
      if(child.exitCode!==null||child.signalCode!==null)return;
      child.kill();
      setTimeout(()=>{
        if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
      },1200).unref();
    },400);
    stop.unref();
    child.once('exit',()=>clearTimeout(stop));
  },serviceBytes);
  child.once('error',()=>channel.close(new Fault('not_ready')));
  child.stderr.on('error',()=>{});
  return channel;
}
