import path from 'node:path';
import {access,readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {brotliDecompressSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
import {checkEntry} from '../../files';
import {failure} from '../../i18n';
import {javaTarget,type JavaVersion,type Loader} from '../../application/itemTargets';
import clients from './clients.json';

interface Pin {
  version:string; main:string; index:string;
  cp:string[]; extra:string[]; mods:string[]; jvm:string[]; args:string[];
}
export interface ClientPlan {
  exe:string; assets:string; index:string; modules:Buffer[];
  command:string[]; legacy:boolean;
  natives?:Map<string,Buffer>;
}
const lock:{hashes:Record<string,string>;targets:Record<string,Pin>}=JSON.parse(
  brotliDecompressSync(Buffer.from(clients.packed,'base64')).toString());
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');

export function setupError(mc:JavaVersion){
  return failure('runtime.javaSetup',{version:mc,java:javaTarget(mc).java});
}

// The per-user host supplies only locations. The editor supplies the complete
// allowlist of entry points, arguments, dependencies and expected hashes.
async function localHost(mc:JavaVersion){
  try{
    if(process.platform!=='win32'||!process.env.LOCALAPPDATA)throw Error();
    const file=path.join(process.env.LOCALAPPDATA,'ModLattice/java/multi.json');
    const {root,homes}=JSON.parse(await readFile(file,'utf8'));
    const java=javaTarget(mc).java,major=java===16?17:java,home=homes[major];
    if(![root,home].every(s=>typeof s==='string'&&path.isAbsolute(s)&&!/[;"\r\n]/.test(s)))throw Error();
    const installed=Number((await readFile(path.join(home,'release'),'utf8')).match(/^JAVA_VERSION="(?:1\.)?(\d+)/m)?.[1]);
    if(installed!==major&&!(major===21&&installed===22))throw Error();
    const exe=path.join(home,'bin/javaw.exe');
    await access(exe);
    return {root:root as string,exe,legacy:major===8};
  }catch{throw setupError(mc);}
}

export async function versionClient(loader:Loader,mc:JavaVersion,signal:AbortSignal):Promise<ClientPlan>{
  const pin=lock.targets[loader+'-'+mc];
  if(!pin||pin.version!==javaTarget(mc).loaders[loader])throw setupError(mc);
  const {root,exe,legacy}=await localHost(mc);
  const resolve=(name:string)=>path.join(root,name);
  const natives=new Map<string,Buffer>(),modules:Buffer[]=[];
  const index='assets/indexes/'+pin.index+'.json';
  for(const name of new Set([...pin.cp,...pin.extra,index,...pin.mods])){
    signal.throwIfAborted();
    const bytes=await readFile(resolve(name)).catch(()=>undefined);
    if(!bytes||sha(bytes)!==lock.hashes[name])throw failure('runtime.javaLibrary',{name:path.basename(name)});
    if(pin.mods.includes(name))modules.push(bytes);
    if(name.endsWith('natives-windows.jar')){
      const dlls=unzipSync(bytes,{filter:f=>/^[\w.-]+\.dll$/i.test(f.name)&&!f.name.includes('x86/')});
      for(const [file,b] of Object.entries(dlls))natives.set(file,Buffer.from(b));
    }
  }
  const jvm=pin.jvm.map(s=>s.replaceAll('$'+'{library_directory}',resolve('libraries'))
    .replaceAll('$'+'{classpath_separator}',path.delimiter).replaceAll('$'+'{version_name}',mc));
  return {exe,assets:resolve('assets'),index:pin.index,modules,legacy,natives,
    command:[...jvm,'-cp',pin.cp.map(resolve).join(path.delimiter),pin.main,...pin.args]};
}

// Never load a stray DLL or overwrite a user-modified file in a test instance.
export async function nativeDirectory(dir:string,files:Map<string,Buffer>){
  const base=path.join(dir,'natives');
  await mkdir(base).catch((e:NodeJS.ErrnoException)=>{if(e.code!=='EEXIST')throw e;});
  await checkEntry(base,true);
  const existing=await readdir(base);
  for(const name of existing){
    const bytes=files.get(name),file=path.join(base,name);
    await checkEntry(file,false);
    if(!bytes||!(await readFile(file)).equals(bytes))throw failure('runtime.javaConflict',{name});
  }
  for(const [name,data] of files)if(!existing.includes(name))
    await writeFile(path.join(base,name),data,{flag:'wx'});
  return base;
}
