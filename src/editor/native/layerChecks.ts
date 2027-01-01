import { read } from '../../../electron/serialization/values';
import {computed,shallowRef,watch} from 'vue';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {display,msg} from '../../../electron/i18n';
import {isTextureName,layerCandidates,textureLayers} from '../../../electron/platforms/bedrock/native/renderChecks';
import {validDimensions} from '../../../electron/texture';
import type {DiskFile} from '../../../electron/api';

type Layer=keyof typeof textureLayers;
type Problem={path:string;level:'error'|'warning';message:string};
interface Source {relative:string;body:unknown;catalog:Catalog;variant:boolean}

async function channels(disk:DiskFile) {
  if(disk.kind!=='png'||!validDimensions(disk.dimensions))throw Error();
  const image=new Image();image.src=disk.content;await image.decode();
  if(disk.sourceChannels)return disk.sourceChannels;
  // Indexed PNGs only use a fourth channel when a pixel actually uses transparency.
  const el=document.createElement('canvas');
  el.width=image.width;el.height=Math.min(image.height,64);
  const ctx=el.getContext('2d',{willReadFrequently:true})!;
  for(let y=0;y<image.height;y+=el.height){
    const h=Math.min(el.height,image.height-y);
    ctx.clearRect(0,0,el.width,h);ctx.drawImage(image,0,-y);
    if(ctx.getImageData(0,0,el.width,h).data.some((v,i)=>i%4===3&&v!==255))return 4;
  }
  return 3;
}
export function useLayerChecks(session:string,source:()=>Source|undefined){
  const layers=computed(()=>{
    const s=source();
    if(!s||s.catalog.roots.rp===undefined)return [];
    const images=new Map(s.catalog.objects.filter(x=>!x.issue&&x.kind==='texture'&&(s.variant||!x.subpack))
      .map(x=>[x.subpack?.relative??x.path.slice(s.catalog.roots.rp!.length),x]));
    return (Object.keys(textureLayers) as Layer[]).flatMap(key=>{
      const v=read(s.body,key);
      if(!isTextureName(v)||/[\\/:]/.test(v))return [];
      const possible=layerCandidates(s.relative,v);
      const matches=possible.flatMap(file=>images.has(file)?[images.get(file)!]:[]);
      return [{key,file:s.relative.slice(0,s.relative.lastIndexOf('/')+1)+v,path:'minecraft:texture_set.'+key,matches}];
    });
  });
  const results=shallowRef<Problem[]>([]);
  const cache=new Map<string,Promise<number>>();
  watch(layers,async(rows,_,cleanup)=>{
    let stale=false;cleanup(()=>stale=true);
    results.value=[];
    const keep=new Set(rows.flatMap(row=>row.matches.map(x=>x.path+'@'+x.hash)));
    for(const k of cache.keys())if(!keep.has(k))cache.delete(k);
    if(!rows.length)return;
    const errors:Problem[]=[];
    for(const row of rows)for(const image of row.matches){
      if(stale)return;
      const {path,key}=row,file=image.path,id=file+'@'+image.hash;
      try{
        if(!cache.has(id))cache.set(id,window.desktop.readDocument(session,file).then(channels));
        const n=await cache.get(id)!;
        const allowed:readonly number[]=textureLayers[key];
        if(allowed.includes(n))continue;
        const legacy=key==='metalness_emissive_roughness_subsurface'&&n===3&&/\.tga$/i.test(file);
        errors.push({path,level:legacy?'warning':'error',message:display(legacy?msg('native.mersRGB',{file}):
          msg('native.textureChannels',{file,actual:n,allowed:allowed.join(' / ')}))});
      }catch{
        cache.delete(id);
        errors.push({path,level:'error',message:display(msg('native.textureImage',{file}))});
      }
    }
    if(!stale)results.value=errors;
  },{immediate:true});
  const errors=computed(()=>{
    const rows:Problem[]=[];
    for(const {path,file,matches} of layers.value)if(matches.length!==1)
      rows.push({path,level:matches.length?'warning':'error',
        message:display(matches.length?msg('native.textureChoices'):msg('native.textureImage',{file}))});
    return rows.concat(results.value);
  });
  return {layers,errors};
}
