<script setup lang="ts">
import {computed,ref,shallowRef,watch,onBeforeUnmount,onMounted} from 'vue';
import {LPropertyInspector,LButton,LSelect,type PropertyField,type PropertyGroup,type MenuItem} from 'lattice-ui';
import type {Field,Registry} from '../../../electron/platforms/bedrock/references/graph';
import {t} from '../../../electron/i18n';
import {poseKey,poseKeys,useCameraTransform} from './cameraTransform';
import {obj} from '../../../electron/platforms/bedrock/native/check';
import {makeProvider,type Selection} from '../resources/selection';
import {resourceRegistry} from '../resources/propertyRegistry';
import ResourceField from '../resources/ResourceField.vue';
import {useNativePicker} from './resources';
import {at,activeEntry,additions,collection,fieldSpec,layerType,layerName,referenceValue,rootOf} from './presentation';
import type {NativeEditor} from './editor';
import ReferenceRows from './ReferenceRows.vue';
import NativeKeyRows from './NativeKeyRows.vue';
import TextureSlots from './TextureSlots.vue';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,make=useNativePicker();
const entry=computed(()=>activeEntry(e));
const selected=computed(()=>{
  const root=rootOf(e);
  if(e.kind==='dialogue')return [...root,'scenes',e.selection,...e.focus];
  return (entry.value?.path??root).concat(e.focus);
});
const body=computed(()=>at(e.data?.data,selected.value));
const tintLabel=(component:string,key:string)=>key==='surface_opacity'?t('native.surfaceOpacity'):
  component==='minecraft:water_appearance'?t('native.waterColor'):component==='minecraft:sky_color'?t('native.skyColor'):
  component==='minecraft:grass_appearance'?t('native.grassColor'):t('native.foliageColor');
const fogLabels={
  air:'native.fog.air',
  water:'native.fog.water',
  weather:'native.fog.weather',
  lava:'native.fog.lava',
  lava_resistance:'native.fog.lava_resistance',
  powder_snow:'native.fog.powder_snow',
  fog_start:'native.fog.fog_start',
  fog_end:'native.fog.fog_end',
  fog_color:'native.fog.fog_color',
  render_distance_type:'native.fog.render_distance_type',
  fixed:'native.fog.fixed',
  render:'native.fog.render',
  transition_fog:'native.fog.transition_fog',
  init_fog:'native.fog.init_fog',
  min_percent:'native.fog.min_percent',
  mid_percent:'native.fog.mid_percent',
  mid_seconds:'native.fog.mid_seconds',
  max_seconds:'native.fog.max_seconds',
} as const;
function fieldName(key:string) {
  return e.kind==='fog'&&Object.hasOwn(fogLabels,key)?t(fogLabels[key as keyof typeof fogLabels]):key;
}
const camera=useCameraTransform(e);
const transform=computed(()=>camera.enabled.value&&!e.focus.length);
const extra=computed(()=>!obj(body.value)?[]:additions(e,body.value).filter(item=>!transform.value||!poseKey(item.label)));
const chosen=ref('');
const option=computed(()=>extra.value.find(x=>x.label===chosen.value));
const optionalResource=computed(()=>option.value?.spec.ref?make(e.catalog,option.value.spec.ref,e.path):undefined);
function add(value?:string|null){
  const item=option.value;
  if(!item||!e.state||e.locked)return;
  const ref=item.spec.ref;
  if(ref&&(!value||!optionalResource.value?.exact(value)))return;
  const path=selected.value.concat(item.path);
  e.edit(path,ref?referenceValue(ref,value!):item.spec.initial,e.state.version);
  chosen.value='';
}
const folded=ref<Record<string,boolean>>({});
type Mapping={path:Field;version:number;provider?:Selection;type?:Registry;optional?:boolean;colorArray?:boolean};
const pending=shallowRef<PropertyField>();
const revision=computed(()=>e.state?.version);
const layerProvider=computed(()=>{
  const files=make(e.catalog,'texture').provider.rows;
  const dir=e.data?.relative.replace(/[^/]*$/,'');
  return makeProvider(files.filter(row=>row.id.replace(/[^/]*$/,'')===dir&&(!e.subpack?
    !e.catalog.objects.find(x=>x.path===row.path)?.subpack:true)).map(row=>({...row,id:row.id.slice(dir!.length),
      aliases:[row.id,row.path??'',row.id.slice(dir!.length).replace(/\.(png|tga)$/i,'')]})));
});
const description=computed(()=>{
  const groups=new Map<string,{label:string;fields:PropertyField[]}>();
  const paths=new Map<string,Mapping>();
  const providers=new Map<Registry,Selection>();
  const path=selected.value,kind=e.kind,version=revision.value;
  if(!kind||version===undefined||collection(kind)&&!entry.value)return {groups,paths};
  const links=new Map((e.data?.links??[]).filter(l=>!l.key&&!l.companion).map(l=>[JSON.stringify(l.field),l.type]));
  const first=entry.value?.caption??entry.value?.label??t('native.params');
  function record(v:unknown,p:Field,base:Field=path,caption=first) {
    if(paths.size>=96||p.length>6||v===undefined||v===null)return;
    const key=String(p.at(-1)??''),abs=base.concat(p),spec=fieldSpec(e,p);
    if(transform.value&&p.length===1&&poseKey(key))return;
    if(['format_version','identifier','description','element_type','processor_type','predicate_type'].includes(key))return;
    if(kind==='dialogue' && p.length && (!['scene_tag','text','name','npc_name'].includes(key)||typeof v!=='string'))return;
    if(kind==='clientBiome'&&p.length>=3&&(!spec.color&&spec.initial===undefined||spec.color&&obj(v)))return;
    if(kind==='biome'&&p.length===2&&!['minecraft:climate','minecraft:map_tints','minecraft:surface_builder','minecraft:surface_parameters','minecraft:mountain_parameters','minecraft:overworld_generation_rules','minecraft:multinoise_generation_rules'].includes(key))return;
    if(kind==='aimPreset'&&['liquid_targeting_list','item_settings'].includes(key)||kind==='aimCategories'&&key==='priorities')return;
    if(kind==='craftingCatalog'&&(key==='groups'||key==='items'&&Array.isArray(v)&&v.every(x=>typeof x==='string')))return;
    if(kind==='processorList'&&key==='rules'&&!e.focus.length)return;

    if(kind==='soundDefinitions'&&key==='sounds')return;
    if(kind==='flipbook'&&key==='frames'&&Array.isArray(v)&&v.every(Number.isInteger))return;
    const layer=kind==='textureSet'?layerType(key,v):undefined;
    const colorArray=Array.isArray(v)&&[3,4].includes(v.length)&&v.every(x=>Number.isInteger(x)&&x>=0&&x<=255)&&
      (layer==='color'||kind==='pointLights'||spec.color===true);
    const vector=Array.isArray(v)&&(spec.vector||kind==='colorGrading')&&[2,3].includes(v.length)&&v.every(Number.isFinite);
    if(obj(v)||Array.isArray(v)&&!vector&&!colorArray) {
      for(const k of Object.keys(v)){
        if(paths.size>=96)break;
        record(Reflect.get(v,k),p.concat(Array.isArray(v)?Number(k):k),base,caption);
      }
      return;
    }
    const groupId=kind==='clientBiome'?'biome-colors':JSON.stringify(abs.slice(0,-1)),id=JSON.stringify(abs);
    const surface=kind==='biome'&&['minecraft:surface_builder','minecraft:surface_parameters'].includes(String(p[1]));
    const material=surface?['type','sea_floor_depth','sea_floor_material','foundation_material','mid_material','top_material','sea_material'].indexOf(key):-1;
    const parent=surface?t('scene.surface'):kind==='biome'&&p[1]==='minecraft:climate'?t('native.climate'):p.slice(kind==='fog'&&p[0]==='distance'?1:0,-1).map(k=>fieldName(String(k))).join(' / ');
    const labels:Record<string,string>={scene_tag:t('native.sceneLabel'),npc_name:t('native.speaker'),text:t('native.speech'),
      inherit_from:t('native.inherits'),weight:t('native.weight'),downfall:t('native.downfall'),temperature:t('native.temp')};
    const group=groups.get(groupId)??{label:parent||caption,fields:[]};
    const layerChannel=kind==='pbr'||kind==='textureSet'&&typeof p.at(-1)==='number';
    const label=material>=0?t('scene.terrainFields').split('|')[material]:kind==='clientBiome'?tintLabel(String(p[1]),key):layerChannel?['M','E','R','S'][Number(key)]??key:
      kind==='languageNames'?key==='0'?t('native.localeId'):t('native.localeName'):
      kind==='dialogue'&&key==='name'?t('native.buttonName'):Object.hasOwn(labels,key)?labels[key]:fieldName(key)||caption;
    const error=e.errors.find(r=>r.path===abs.join('.'))?.message;
    const common={id,label,invalid:!!error};
    const type=layer==='texture'?'texture':kind==='soundDefinitions'&&!p.length&&e.focus.length?'audio':spec.ref??links.get(id);
    const mapping:Mapping={path:abs,version:version!,optional:!spec.required&&(spec.initial!==undefined||!!spec.ref),colorArray};
    let field:PropertyField;
    if(typeof v==='string'&&type&&!['script','uiControl','uiVariable'].includes(type)){
      let provider=providers.get(type);
      if(!provider) {
        provider=layer==='texture'?layerProvider.value:make(e.catalog,type,e.path).provider;
        providers.set(type,provider);
      }
      mapping.provider=provider;mapping.type=type;
      field={...common,kind:'resource',value:provider.exact(v)?.id??v,provider};
    } else if(colorArray||typeof v==='string'&&/^#([\da-f]{6}|[\da-f]{8})$/i.test(v)&&(key.includes('color')||spec.color||layer==='color')){
      const hex=typeof v==='string'?v:'#'+v.map((n:number)=>n.toString(16).padStart(2,'0')).join('');
      field={...common,kind:'color',value:hex,alpha:hex.length===9};
    } else if(vector)field={...common,kind:'vector',value:v.slice() as [number,number]|[number,number,number],min:spec.min,max:spec.max};
    else if(typeof v==='boolean')field={...common,kind:'boolean',value:v};
    else if(typeof v==='number'&&Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v))) {
      const min=layerChannel?0:spec.min,max=layerChannel?255:spec.max;
      field={...common,kind:min!==undefined&&max!==undefined?'range':'number',value:v,
        min:min??-Number.MAX_SAFE_INTEGER,max:max??Number.MAX_SAFE_INTEGER,
        step:layerChannel||spec.whole?1:spec.step,precision:layerChannel||spec.whole?0:undefined};
    } else if(typeof v==='string'&&spec.options?.includes(v))field={...common,kind:'enum',value:v,
        options:spec.options.map(value=>({label:fieldName(value),value}))};
    else if(typeof v==='string')field={...common,kind:'text',value:v};
    else return;
    group.fields.push(field);
    groups.set(groupId,group);paths.set(id,mapping);
  }
  if(kind==='structureSet')record(e.data?.body?.placement,['placement'],rootOf(e));
  if(kind==='templatePool')record(e.data?.body?.fallback,['fallback'],rootOf(e));
  if(kind==='clientBiome')groups.set('biome-colors',{label:t('native.surfaceTint'),fields:[]});
  if(transform.value){
    const p=camera.frame.value;
    groups.set('camera-transform',{label:t('cameraTools.transform'),fields:[
      {id:'camera-position',kind:'vector',label:t('cameraTools.position'),value:[p.pos_x,p.pos_y,p.pos_z],
        step:.1,scrubSpeed:.25},
      {id:'camera-rotation',kind:'vector',label:t('cameraTools.rotation'),value:[p.rot_x,p.rot_y],
        step:1,unit:'°',scrubSpeed:.25}
    ]});
  }
  record(body.value,[]);
  return {groups,paths};
});
const groups=computed<PropertyGroup[]>(()=>[...description.value.groups].map(([id,g])=>({
  ...g,id,collapsed:folded.value[id]??false,
  fields:g.fields.map(f=>pending.value?.id===f.id?pending.value:f)
})));
function menu(group:PropertyGroup):MenuItem[] {
  if(group.id==='camera-transform')return poseKeys.filter(k=>e.data?.body?.[k]!==undefined).map(k=>{
    const field=group.fields[k.startsWith('pos_')?0:1];
    return {id:k,label:t('native.inheritField')+' '+field.label+' '+k.slice(-1).toUpperCase(),icon:'reset',disabled:e.locked};
  });
  const items:MenuItem[]=group.fields.filter(f=>description.value.paths.get(f.id)?.optional).map(f=>({
    id:f.id,label:t('native.inheritField')+' '+f.label,icon:'trash',disabled:e.locked
  }));
  if(e.kind==='clientBiome')for(const item of extra.value)items.push({id:'add:'+item.label,
    label:tintLabel(item.path[1],item.path[2]),icon:'plus',disabled:e.locked});
  return items;
}
function clear(group:string,id:string) {
  if(group==='camera-transform'&&transform.value&&poseKey(id)&&e.state?.root){
    e.edit([e.state.root,id],undefined,e.state.version);return;
  }
  if(e.kind==='clientBiome'&&id.startsWith('add:')){chosen.value=id.slice(4);add();return;}
  const m=description.value.paths.get(id);
  if(e.kind==='clientBiome'&&m?.optional){
    const parent=m.path.slice(0,-1),body=at(e.data?.data,parent);
    if(obj(body)&&Object.keys(body).length===1){e.edit(parent,undefined,m.version);return;}
    if(parent.at(-1)==='minecraft:sky_color'){e.issue=t('native.visualPreserve');return;}
  }
  if(m?.optional)e.edit(m.path,undefined,m.version);
}
function locate(_:string,id:string,action:string) {
  const m=description.value.paths.get(id);
  if(!m||action!=='locate')return;
  const currentId=at(e.data?.data,m.path);
  const file=typeof currentId==='string'?m.provider?.exact(currentId)?.path:undefined;
  if(file)emit('open',file);
}
function converted(field:PropertyField,m:Mapping) {
  const value=field.value;
  if(m.type&&typeof value==='string'){
    if(e.kind==='textureSet')return layerName(value,layerProvider.value.rows,at(e.data?.data,m.path));
    return referenceValue(m.type,value,at(e.data?.data,m.path));
  }
  if(m.colorArray&&typeof value==='string')return value.slice(1).match(/../g)?.map(s=>parseInt(s,16));
  return value;
}
function poseChange(field:PropertyField){
  if(!transform.value||field.kind!=='vector')return;
  const [x,y,z]=field.value;
  if(field.id==='camera-position')return {pos_x:x,pos_y:y,pos_z:z};
  if(field.id==='camera-rotation')return {rot_x:x,rot_y:y};
}
function write(field:PropertyField) {
  const values=poseChange(field);
  if(values){camera.commit(values,'inspector');return;}
  const m=description.value.paths.get(field.id);
  if(!m||m.version!==revision.value||e.locked)return;
  if(field.value===null){
    if(m.optional)e.edit(m.path,undefined,m.version);
    else e.issue=t('native.requiredRef');
    return;
  }
  const value=converted(field,m);
  if(value!==undefined&&JSON.stringify(value)!==JSON.stringify(at(e.data?.data,m.path)))e.edit(m.path,value,m.version);
}
let pointer:number|undefined;
function cancel(){pointer=undefined;pending.value=undefined;e.previewField=undefined;camera.finish('inspector',false)}
function finish(){const f=pending.value;cancel();if(f)write(f)}
function change(_:string,field:PropertyField){
  if(field.kind==='text'||pointer!==undefined) {
    pending.value=field;
    const values=poseChange(field);
    if(values)camera.preview('inspector',values);
    const m=description.value.paths.get(field.id);
    if(m)e.previewField={path:m.path,value:converted(field,m)};
  }else write(field);
}
function keydown(event:KeyboardEvent){
  if(event.isComposing||event.keyCode===229)return;
  if(event.key==='Escape'&&pending.value){event.stopPropagation();cancel()}
  else if(event.key==='Enter'&&(event.target instanceof HTMLInputElement))event.target.blur();
}
function press(event:PointerEvent){
  if(event.button!==0||!(event.target as HTMLElement)?.closest('[role=slider],input[type=range],[data-scrub]'))return;
  if(pending.value)finish();pointer=event.pointerId;
}
function release(event:PointerEvent){if(pointer===event.pointerId)finish()}
function save(event:KeyboardEvent){
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&!event.isComposing&&pending.value)finish();
}
onMounted(()=>window.addEventListener('keydown',save,true));
onBeforeUnmount(()=>{window.removeEventListener('keydown',save,true);cancel()});
watch([revision,()=>e.path,()=>JSON.stringify(selected.value),()=>e.locked],()=>{chosen.value='';cancel()},{flush:'sync'});
</script>
<template>
  <div data-native-properties @keydown.capture="keydown" @focusout="pointer===undefined&&finish()" @pointerdown.capture="press"
    @pointerup="release" @pointercancel="cancel" @lostpointercapture="release">
    <LPropertyInspector v-if="groups.length" :model-value="groups" :registry="resourceRegistry" :label="t('native.params')"
      :disabled="e.locked" :group-menu="menu" @group-action="clear" @action="locate" @change="change"
      @update:model-value="rows=>rows.forEach(g=>folded[g.id]=!!g.collapsed)"/>
    <div v-if="extra.length&&e.kind!=='clientBiome'" class="add">
      <LSelect v-model="chosen" :label="t('native.newProperty')" :disabled="e.locked"
        :options="[{value:'',label:t('native.newProperty')},...extra.map(x=>({value:x.label,label:fieldName(x.label)}))]"/>
      <LButton v-if="!optionalResource" :disabled="e.locked||!option" icon="plus" icon-only :label="t('native.add')" :title="t('native.add')" @click="add()"/>
      <ResourceField v-else :key="chosen" :model-value="null" :provider="optionalResource.provider" :label="chosen" :disabled="e.locked" @update:model-value="add"/>
    </div>
    <ReferenceRows v-if="e.kind==='craftingCatalog'&&obj(body)&&Array.isArray(body.items)&&body.items.every((x:unknown)=>typeof x==='string')"
      :editor="e" :field="[...selected,'items']" type="stack" label="items" @open="$emit('open',$event)"/>
    <template v-if="e.kind==='aimCategories'&&body">
      <NativeKeyRows v-for="k in ['entities','blocks']" :key="k" :editor="e" :path="[...selected,'priorities',k]" :keys="k==='entities'?'entity':'block'" @open="$emit('open',$event)"/>
    </template>
    <NativeKeyRows v-if="e.kind==='aimPreset'" :editor="e" :path="[...selected,'item_settings']" keys="item" values="aimCategories" @open="$emit('open',$event)"/>
    <TextureSlots v-if="e.kind==='textureSet'" :editor="e" :images="layerProvider"/>
    <ReferenceRows v-if="e.kind==='aimPreset'" :editor="e" :field="[...selected,'liquid_targeting_list']" type="item" label="liquid_targeting_list" @open="$emit('open',$event)"/>

  </div>
</template>
<style scoped>
.add{display:flex;gap:4px;flex-wrap:wrap;padding-block:6px}
.add>:first-child{flex:1;min-width:0}
.add>:nth-child(2):not(button){flex-basis:100%}
[data-native-properties] :deep(.l-property-row){min-width:0}
[data-native-properties] :deep(.l-property-row label){overflow-wrap:anywhere}
</style>
