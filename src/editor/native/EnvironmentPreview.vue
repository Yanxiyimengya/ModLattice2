<script setup lang="ts">
import { read, record } from '../../../electron/serialization/values';
import {computed,defineAsyncComponent,shallowRef,watch} from 'vue';
import {t} from '../../../electron/i18n';
import {documentJson} from '../../../electron/platforms/bedrock/bedrock';
import {visualKinds} from '../../../electron/platforms/bedrock/native/clientBiome';
import {profile} from '../../../electron/platforms/bedrock/native/registry';
import type {Field} from '../../../electron/platforms/bedrock/references/graph';
import {activeEntry,rootOf,at} from './presentation';
import {projectEnvironment} from '../world/projectEnvironment';
import type {EnvironmentSource,SampleSettings} from '../world/environmentFrame';
import type {NativeEditor} from './editor';

const WorldPreview=defineAsyncComponent(()=>import('../world/WorldPreview.vue'));
const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
function resetFlat(){
  e.worldPreview.water=false;
  e.worldPreview.underwater=false;
}
const linked=shallowRef<SampleSettings>({});
watch([()=>e.kind,()=>e.report,()=>e.pending,()=>e.referencedRevision,()=>e.catalog,()=>e.id],async(_,__,cleanup)=>{
  if(e.kind!=='clientBiome'&&e.kind!=='biome')return;
  let stale=false;
  cleanup(()=>stale=true);
  if(!e.report&&e.pending)return;
  const next:SampleSettings={};
  if(e.kind==='biome'){
    const paired=await projectEnvironment(e.catalog,e.readText,e.id,false,e.session).catch(()=>({}));
    if(!stale)linked.value=paired;
    return;
  }
  await Promise.all(visualKinds.map(async kind=>{
    const matches=e.report?.dependencies.filter(d=>d.use.type===kind);
    if(matches?.length!==1||matches[0].definitions.length!==1)return;
    const path=matches[0].definitions[0].path;
    try{next[kind]=documentJson(path,await e.readText(path))[profile(kind).root!]}catch{/* reference diagnostics own the error */}
  }));
  if(!stale)linked.value=next;
},{immediate:true});
function overlay(body:unknown,path:Field,value:unknown):unknown {
  if(!path.length)return value;
  const [key,...rest]=path;
  const result=Array.isArray(body)?body.slice():{...record(body)};
  Reflect.set(result,key,overlay(read(body,key),rest,value));
  return result;
}
const source=computed<EnvironmentSource>(()=>{
  if(!e.kind)return {settings:{}};
  const change=e.previewField,draft=e.renderDraft;
  let body=e.data?.body;
  if(change)body=overlay(body,change.path.slice(rootOf(e).length),change.value);
  if(draft)body=overlay(body,draft.key.split('.'),draft.value);
  const lamp=e.kind==='localLights'?e.lightPreview||read(activeEntry(e)?.value,'light_color'):
    e.kind==='pointLights'?at(body,activeEntry(e)?.path.slice(rootOf(e).length)??[]):undefined;
  const base=e.vanillaFog?{...linked.value,fog:e.vanillaFog.settings}:linked.value;
  return {settings:{...base,[e.kind]:body},renderDistance:e.worldPreview.chunks*16,keyTime:draft?.time,emitter:lamp,
    block:e.kind==='localLights'?e.lightBlock||activeEntry(e)?.label:lamp?activeEntry(e)?.label:undefined};
});
const effects:Record<string,string>={
  atmosphere:'sky_zenith_color / sky_horizon_color / rayleigh_strength / sun / moon_mie_strength / sun_glare_shape',
  lighting:'ambient / sky.intensity / sun / moon / orbital_offset_degrees',
  clientBiome:t('native.fog.visualHint'),fog:t('native.fog.fogHint'),
  colorGrading:'midtones.saturation / contrast',shadows:'shadow_style',
  cubemap:'lighting.sky_light_contribution / directional_light_contribution / ambient_light_illuminance',
  pointLights:'colors',localLights:'light_color',pbr:'blocks / M / E / R'
};
const hint=computed(()=>[e.kind,...Object.keys(linked.value)].map(k=>effects[k!]).filter(Boolean).join('\n'));
</script>
<template>
  <WorldPreview :local-light="e.kind==='localLights'" v-model:map="e.previewMap" :session="e.session" :catalog="e.catalog" :source="source"
    :hint="hint" :controls="e.worldPreview" @reset-flat="resetFlat"
    @can-dive="e.worldPreview.canDive=$event" @medium="e.worldPreview.underwater=$event"/>
</template>
