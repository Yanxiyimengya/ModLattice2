import path from 'node:path';
import {readFile, access, writeFile} from 'node:fs/promises';
import {spawn, execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {promisify} from 'node:util';
import {gameVersion, loaderVersions, type Loader} from '../../application/itemTargets';
import {failure, msg} from '../../i18n';
import {writeDisk,readBytes,missing,digest} from '../../files';
import type {LaunchResult, LogSink} from '../../runtime/adapter';
import lock from './client-lock.json';

const running = new Set<string>();
export const clientRunning = (dir:string) => running.has(dir);
const main = {
  fabric: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
  forge: 'net.minecraftforge.bootstrap.ForgeBootstrap',
  neoforge: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
};
const sha256 = (bytes:Buffer) => createHash('sha256').update(bytes).digest('hex');

// Host configuration is provisioned outside all projects. Never read JVM flags,
// class paths, launcher accounts or executable commands from a project.
export async function clientHost() {
  const local=process.env.LOCALAPPDATA;
  if(!local || process.platform!=='win32')throw failure('runtime.javaSetup');
  const base=path.join(local,'ModLattice','java',gameVersion);
  try {
    const config:unknown=JSON.parse(await readFile(path.join(base,'client.json'),'utf8'));
    if(!config || typeof config!=='object'|| !('game' in config)|| !('javaHome' in config)) throw Error();
    const {game,javaHome}=config;
    if(typeof game!=='string'||typeof javaHome!=='string'||!path.isAbsolute(game)||!path.isAbsolute(javaHome)) throw Error();
    const exe=path.join(javaHome,'bin/java.exe');
    await access(exe);
    await access(path.join(game,'assets/indexes/19.json'));
    if(!/^JAVA_VERSION="21[."]/m.test(await readFile(path.join(javaHome,'release'),'utf8')))throw Error();
    return {base,game,exe};
  }catch{throw failure('runtime.javaSetup');}
}

export async function prepareClient(loader:Loader,signal:AbortSignal) {
  const {base,game,exe}=await clientHost();
  const resolve=(key:string)=>path.join(key.startsWith('fabric/')?base:game,key);
  const neo=loader==='neoforge',fab=loader==='fabric';
  const inputs=new Set([...lock.cp[loader],...neo?[...lock.modules,...lock.extra]:[],...fab?[lock.api]:[]]);
  const hashes:Record<string,string>=lock.hashes;
  let api:Buffer|undefined;
  for(const name of inputs){
    signal.throwIfAborted();
    const bytes=await readFile(resolve(name)).catch(()=>undefined);
    if(!bytes||sha256(bytes)!==hashes[name])throw failure('runtime.javaLibrary',{name:path.basename(name)});
    if(name===lock.api)api=bytes;
  }
  const classPath=(keys:string[])=>keys.map(resolve).join(';');
  const modules=neo?[
    '-DignoreList=client-extra,1.21.4.jar','-DlibraryDirectory='+path.join(game,'libraries'),
    '-p',classPath(lock.modules),'--add-modules','ALL-MODULE-PATH',
    '--add-opens','java.base/java.util.jar=cpw.mods.securejarhandler',
    '--add-opens','java.base/java.lang.invoke=cpw.mods.securejarhandler',
    '--add-exports','java.base/sun.security.util=cpw.mods.securejarhandler',
    '--add-exports','jdk.naming.dns/com.sun.jndi.dns=java.naming'
  ]:[];
  const bootstrap=fab?[]:neo?[
    '--fml.neoForgeVersion',loaderVersions.neoforge,'--fml.fmlVersion','6.0.11',
    '--fml.mcVersion',gameVersion,'--fml.neoFormVersion','20241203.161809','--launchTarget','neoforgeclient'
  ]:['--launchTarget','forge_client'];
  return {api,async launch(dir:string, sink:()=>LogSink|undefined):Promise<LaunchResult>{
    if(running.has(dir))throw failure('runtime.active');
    // Local single-player development session, never a launcher/account login.
    const args=['-Xmx2304m',...process.env.ML_TRACE==='1'?['-Dmodlattice.trace=true']:[],'-XX:ActiveProcessorCount=5','-Djava.io.tmpdir='+dir,'-Duser.home='+dir,
      '-Djava.net.preferIPv4Stack=true','-cp',classPath(lock.cp[loader]),...modules,main[loader],
      '--version',gameVersion,'--gameDir',dir,'--assetsDir',path.join(game,'assets'),'--assetIndex','19',
      '--username','MLTester','--accessToken','0','--uuid','b3dc5d6f63394685a49fdc481bc25251',
      '--disableMultiplayer',...bootstrap];
    const env={...process.env};
    for(const name of Object.keys(env))if(/^(?:JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|CLASSPATH)$/i.test(name))delete env[name];
    const argFile=path.join(dir,'client.args');
    // java.exe @argfile keeps long Windows classpaths outside CreateProcess.
    const content=args.map(s=>'"'+s.replaceAll('\\','/')+'"').join('\n');
    const prior=await readBytes(argFile,1024*1024).catch(e=>{if(!missing(e))throw e;});
    if((await writeDisk(argFile,Buffer.from(content),prior?digest(prior):null)).status!=='saved')throw failure('errors.conflict');
    await writeFile(path.join(dir,'options.txt'),'onboardAccessibility:false\nrenderDistance:8\nsimulationDistance:5\n',{flag:'wx'})
      .catch((error:NodeJS.ErrnoException)=>{if(error.code!=='EEXIST')throw error;});
    signal.throwIfAborted();
    running.add(dir);
    try {
      const child=spawn(exe,['-Dmodlattice.instance='+path.basename(dir),'@client.args'],{cwd:dir,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
      const log=path.join(dir,'logs/latest.log');
      for(const stream of [child.stdout,child.stderr]){
        createInterface({input:stream}).on('line',line=>{
          const raw=line.replace(/\x1b\[[0-9;]*m/g,'').slice(0,4096);
          if(!raw.trim())return;
          const level=/\/(?:ERROR|FATAL)\]|Exception in thread/.test(raw)?'error':/\/WARN\]/.test(raw)?'warning':'info';
          sink()?.write([{level,raw,message:raw,file:log}],log);
        });
      }
      const ended=new Promise<void>(resolve=>child.once('close',code=>{
        running.delete(dir);
        if(code!==0) {
          const raw='Java '+loader+' · '+code;
          sink()?.write([{level:'error',raw,message:raw}],log);
        }
        resolve();
      }));
      await once(child,'spawn');
      return {status:'running',message:msg('runtime.javaLaunched',{name:loader}),exited:ended,
        async exit(){
          if(child.exitCode!==null || !child.pid)return ended;
          // Only request a normal window close from this exact child. Never
          // kill Java globally or forcibly terminate a process saving a world.
          const command='$p=Get-Process -Id ([int]$env:ML_JAVA_PID) -ErrorAction Stop; '+
            'if($p.Path -ne $env:ML_JAVA_EXE -or !$p.CloseMainWindow() -or !$p.WaitForExit(25000)){exit 1}';
          await promisify(execFile)(path.join(process.env.SystemRoot!,'System32/WindowsPowerShell/v1.0/powershell.exe'),
            ['-NoProfile','-NonInteractive','-Command',command],
            {windowsHide:true,timeout:30000,env:{...env,ML_JAVA_PID:String(child.pid),ML_JAVA_EXE:exe}})
            .catch(()=>{
              // Closing the game directly can beat the window-close request.
              if(child.exitCode===null&&child.signalCode===null)throw failure('runtime.unowned');
            });
          await ended;
        }};
    }catch(error){running.delete(dir);throw error;}
  }};
}
