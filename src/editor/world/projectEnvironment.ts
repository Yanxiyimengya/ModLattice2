import {read as readValue} from '../../../electron/serialization/values';
import {documentJson,type Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {visualKinds,visualSlot} from '../../../electron/platforms/bedrock/native/clientBiome';
import {profile} from '../../../electron/platforms/bedrock/native/registry';
import type {SampleSettings} from './environmentFrame';

type Reader=(file:string)=>Promise<string>;
type Layer='clientBiome'|'shadows'|'pbr'|typeof visualKinds[number];
export function biomeOptions(catalog:Catalog){
  const ids=catalog.objects.filter(o=>!o.subpack&&o.kind==='clientBiome'&&o.id&&!o.issue).map(o=>o.id!);
  const unique=new Set(ids),seen=new Set<string>();
  for(const id of ids){
    if(seen.has(id))unique.delete(id);
    seen.add(id);
  }
  return [...unique].sort().map(id=>({value:id,label:id}));
}

// A project definition, even a broken or ambiguous one, takes precedence.
// Keep the fallback in the preview snapshot only. Never change reference diagnostics.
export async function stockFog(session:string,catalog:Catalog,client:unknown){
  const identifier=readValue(client,'components','minecraft:fog_appearance','fog_identifier');
  if(typeof identifier!=='string'||!identifier.startsWith('minecraft:fog_')||
    catalog.objects.some(o=>o.kind==='fog'&&(o.id===identifier||o.nativeIds?.includes(identifier))))return;
  return window.desktop.previewScene(session,{type:'vanillaFog',identifier}).then(r=>r.fog,()=>undefined);
}

// A behavior biome can borrow the paired client definition. Never guess
// which definition wins when packs have duplicate identifiers.
export async function projectEnvironment(catalog:Catalog,read:Reader,id:string,global=false,session?:string){
  const result:SampleSettings={};
  const entries=catalog.objects.filter(o=>!o.issue&&(!global||!o.subpack));
  async function load(kind:Layer,identifier?:string){
    const hits=entries.filter(o=>o.kind===kind&&(identifier===undefined||o.id===identifier));
    if(hits.length!==1)return;
    const file=hits[0].path;
    const value=documentJson(file,await read(file))[profile(kind).root!];
    if(identifier!==undefined&&value?.description?.identifier!==identifier)return;
    result[kind]=value;
  }
  if(id)await load('clientBiome',id);
  const components=readValue(result,'clientBiome','components');
  await Promise.all([
    ...visualKinds.map(kind=>{
      const {component,key}=visualSlot(kind);
      const ref=readValue(components,component,key);
      if(typeof ref==='string'&&ref)return load(kind,ref);
    }),
    ...(global?[load('shadows'),load('pbr')]:[])
  ]);
  if(session&&!result.fog)result.fog=await stockFog(session,catalog,result.clientBiome);
  return result;
}
