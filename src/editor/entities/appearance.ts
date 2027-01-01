import {read,text as asText} from '../../../electron/serialization/values';
import { computed, shallowRef, watch, type Ref } from 'vue';
import type { Catalog } from '../../../electron/platforms/bedrock/bedrock';
import type { LocalAppearance } from '../../../electron/platforms/bedrock/entities/preview';
import type { Data } from '../../../electron/platforms/bedrock/entities/schema';
import {t} from '../../../electron/i18n';
import { linkedMethod } from '../renderer/resolve';
import type { PreviewOption } from '../modelPreviews';

export function useAppearance(desc:Ref<Data>,catalog:Ref<Catalog>,draft:(path:string)=>string|undefined,client:()=>string|undefined) {
  const models=computed<PreviewOption[]>(()=>catalog.value.objects.filter(o=>o.kind==='model'&&!o.issue).flatMap(o=>(o.geometry??[]).map(id=>({
    id,path:o.path,label:id,value:o.path+'#'+id,kind:'model',drop:o.geometry?.length===1?o.path:undefined
  }))));
  const textures=computed<PreviewOption[]>(()=>catalog.value.objects.filter(o=>o.kind==='texture'&&!o.issue&&/\.(png|tga)$/i.test(o.path)).map(o=>({
    id:o.path.slice(catalog.value.roots.rp?.length??0,-4),path:o.path,label:o.label,value:o.path,kind:'texture'
  })));
  const geometry=computed(()=>asText(read(desc.value,'geometry','default'))??'');
  const skin=computed(()=>(asText(read(desc.value,'textures','default'))??'').replace(/\.(png|tga)$/i,''));
  const matches=computed(()=>models.value.filter(m=>m.id===geometry.value));
  const model=computed(()=>matches.value.length===1?matches.value[0]:undefined);
  const texture=computed(()=>textures.value.find(m=>m.id===skin.value));
  const external=shallowRef<LocalAppearance>();
  const query=computed(()=>new URLSearchParams({
    version:catalog.value.target?.version??'',
    geometry:matches.value.length?'':geometry.value,texture:texture.value?'':skin.value,
  }).toString());
  let pending=Promise.resolve();
  watch(query,(params,_,cleanup)=>{
    external.value=undefined;
    if(params.endsWith('&geometry=&texture=')){external.value={};pending=Promise.resolve();return;}
    const cancel=new AbortController();
    cleanup(()=>cancel.abort());
    pending=fetch('/preview/bedrock-entity?'+params,{signal:cancel.signal})
      .then(res=>res.ok?res.json():{})
      .catch(()=>({}))
      .then(data=>{if(!cancel.signal.aborted)external.value=data;});
  },{immediate:true});
  // External references have no project file or thumbnail. Locate the RP
  // description that declares them and keep them out of project pick lists.
  function local(kind:'model'|'texture',id:string,available:boolean,invalid:boolean):PreviewOption {
    return {kind,label:t(invalid?'mob.invalidRef':available?'mob.local':'mob.unavailable')+' / '+id,
      value:'@vanilla/'+id,locate:client()};
  }
  const invalidModel=computed(()=>!!geometry.value && (!/^geometry\.[\w.-]+$/.test(geometry.value) || matches.value.length>1));
  const invalidTexture=computed(()=>!!skin.value && (!/^textures\/[\w./-]+$/.test(skin.value)||skin.value.includes('..')));
  const look=computed(()=>({
    path:model.value?.path ?? (external.value?.geometry?'@vanilla/'+geometry.value:undefined),
    id:geometry.value, texture:texture.value?.path, image:external.value?.texture,
    draft:model.value?.path?draft(model.value.path):external.value?.geometry,
    invalidModel:invalidModel.value,invalidTexture:invalidTexture.value,
    localModel:geometry.value&&!model.value?local('model',geometry.value,!!external.value?.geometry,invalidModel.value):undefined,
    localTexture:skin.value&&!texture.value?local('texture',skin.value,!!external.value?.texture,invalidTexture.value):undefined,
    method:linkedMethod(asText(read(desc.value,'materials','default'))),
  }));
  return {models,textures,model,texture,look,external,resolveAppearance:()=>pending};
}

export interface ActorContext {
  path:string; id:string; owner:string; alias:string; side:'bp'|'rp';
  events:string[]; properties:string[]; refs:Record<string,string>;
  look:ReturnType<typeof useAppearance>['look']['value'];
}
