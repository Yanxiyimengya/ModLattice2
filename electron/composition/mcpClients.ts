import profiles from './mcpClients.json';
import {app} from 'electron';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {delimiter,isAbsolute,join} from 'node:path';
import {publish,registry} from './localMcp';

const execute=promisify(execFile);
const windows=process.platform==='win32';
const paths=(process.env.PATH??'').split(delimiter).filter(isAbsolute);
function binary(name:string){
  return paths.map(p=>join(p,name+(windows?'.exe':''))).find(p=>existsSync(p));
}
export function stageGateway(){
  const dir=registry(app.getPath('userData'));
  for(const name of ['entryPoints.js','global-mcp.js']){
    const script=join(dir,name),source=readFileSync(join(__dirname,'../protocols',name));
    if(existsSync(script)&&readFileSync(script).equals(source))continue;
    const tmp=script+'.'+process.pid;
    writeFileSync(tmp,source,{mode:0o600});
    renameSync(tmp,script);
  }
  publish(join(dir,'runtime.json'),{editor:process.execPath,app:app.isPackaged?undefined:app.getAppPath(),
    worker:join(__dirname,'../protocols/headless.js')});
  return join(dir,'global-mcp.js');
}

type Profile=typeof profiles[number];
async function cli(profile:Profile,node:string){
  const exe=binary(profile.executable);
  if(exe)return [exe];
  if(windows){
    const npm=paths.map(p=>join(p,'node_modules',profile.npmEntry)).find(p=>existsSync(p));
    if(npm)return [node,npm];
    const ps=join(process.env.SystemRoot??'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
    const {stdout}=await execute(ps,['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage '+profile.windowsPackage+').InstallLocation'],{windowsHide:true,timeout:10000});
    const packaged=join(stdout.trim(),profile.windowsEntry);
    if(isAbsolute(packaged)&&existsSync(packaged))return [packaged];
  }
  return [];
}
export async function integrate(req:Extract<import('../agent/protocol').Request,{type:'integration'}>){
  const script=stageGateway();
  const node=binary('node');
  const command=node??'node';
  const name='modlattice';
  const args=[script,...req.headless?['--headless']:[]];
  if(req.action==='config')return JSON.stringify({mcpServers:{[name]:{command,args}}},null,2);
  if(req.action==='command')return 'node "'+script+'"'+(req.headless?' --headless':'');
  const profile=profiles.find(p=>p.id===req.client);
  if(!profile)return 'missing';
  if(!node)return 'nodeMissing';
  const [exe,...prefix]=await cli(profile,node).catch(()=>[]);
  if(!exe)return 'missing';
  // Only bundled adapters can define an executable or arguments.
  const run=(template:string[])=>execute(exe,[...prefix,...template.flatMap(a=>
    a==='{args}'?args:a==='{command}'?[command]:a==='{name}'?[name]:[a])],{
    cwd:app.getPath('home'),windowsHide:true,timeout:20000,maxBuffer:1024*1024
  });
  const status=async()=>{
    const config=await run(profile.inspect).catch(()=>undefined);
    if(!config)return 'absent';
    const entry=JSON.parse(config.stdout),transport=entry[profile.transportField];
    return entry.enabled!==false&&transport?.command===command&&transport.args?.[0]===script?
      transport.args.includes('--headless')?'headless':'installed':'other';
  }
  if(req.action==='install')await run(profile.install);
  if(req.action==='remove'&&['installed','headless'].includes(await status()))await run(profile.remove);
  return status();
}
