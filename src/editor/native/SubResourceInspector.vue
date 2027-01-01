<script setup lang="ts">
import {computed,defineAsyncComponent,inject,provide,ref,shallowRef,watch} from 'vue';
import {LButton,LIcon,LPropertyRow,type IconName} from 'lattice-ui';
import type {DiskFile} from '../../../electron/api';
import {plugin} from '../../../electron/platforms/bedrock/bedrock';
import {diagnostic,display,t,type Text} from '../../../electron/i18n';
import {icons} from '../libraryTree';
import Thumbnail from '../Thumbnail.vue';
import ResourceIcon from '../resources/ResourceIcon.vue';
import {subAncestorsKey,subDepthKey,subInspectorKey,subLevelColor,type SubTarget} from '../resources/subInspector';
import {labels} from '../world/labels';
import {useNativeEditor} from './editor';

const NativeInspector=defineAsyncComponent(()=>import('./NativeInspector.vue'));
const AssetInspector=defineAsyncComponent(()=>import('../AssetInspector.vue'));

const props=defineProps<{target:SubTarget;depth:number}>();
const emit=defineEmits<{close:[];browse:[]}>();

const host=inject(subInspectorKey);
const parentAncestors=inject(subAncestorsKey,undefined);
const l=computed(labels);
const color=computed(()=>subLevelColor(props.depth));

const targetPath=computed(()=>props.target.mode==='choice'?'':props.target.path);
const isCycle=computed(()=>(!!targetPath.value&&(parentAncestors?.value.has(targetPath.value)??false))||props.depth>6);
const nextAncestors=computed(()=>{
  const set=new Set(parentAncestors?.value??[]);
  if(targetPath.value)set.add(targetPath.value);
  return set;
});
provide(subDepthKey,props.depth);
provide(subAncestorsKey,nextAncestors);

const entry=computed(()=>targetPath.value?host?.catalog.value.objects.find(o=>o.path===targetPath.value):undefined);
const loading=ref(false);
const error=ref<Text>();
const assetDisk=shallowRef<DiskFile>();
const assetError=ref<Text>('');

// Native mode: mount headless managed Document for live inline editing.
watch([()=>props.target,isCycle],async([target,cyclic],_,cleanup)=>{
  error.value=undefined;
  if(!host||cyclic||target.mode!=='native')return;
  let stale=false;cleanup(()=>{stale=true;});
  loading.value=true;
  try{await host.docs.ensureDocument(target.path,true);}
  catch(err){if(!stale)error.value=diagnostic(err);}
  finally{if(!stale)loading.value=false;}
},{immediate:true});

// Asset mode: read DiskFile snapshot for AssetInspector (ImagePreview / 3D Model / Audio / Animation).
watch([()=>props.target,()=>entry.value?.hash,isCycle],async([target,,cyclic],old,cleanup)=>{
  assetError.value='';
  if(!host||cyclic||target.mode!=='asset'){assetDisk.value=undefined;return;}
  if(old?.[0]?.mode!=='asset'||old?.[0]?.path!==target.path)assetDisk.value=undefined;
  let stale=false;cleanup(()=>{stale=true;});
  try{
    const disk=await window.desktop.readDocument(host.session,target.path);
    if(!stale)assetDisk.value=disk;
  }catch(err){
    if(!stale){assetError.value=diagnostic(err);assetDisk.value=undefined;}
  }
},{immediate:true});

const nativeEntry=computed(()=>props.target.mode==='native'?entry.value:undefined);
const doc=computed(()=>{
  if(!host||props.target.mode!=='native')return;
  const asset=nativeEntry.value?.biomeAsset;
  const key=asset?.primary??props.target.path;
  return host.docs.files.find(f=>f.path===key||f.biome?.clientBiome===props.target.path);
});
const subEditor=host?useNativeEditor(host.session,host.project,host.docs,host.catalog,nativeEntry,()=>{},{doc,entry:nativeEntry}):undefined;

const headIcon=computed<IconName>(()=>{
  if(props.target.mode==='native')return subEditor?.kind?icons[subEditor.kind]:'layers';
  if(props.target.mode==='asset'){
    if(props.target.kind==='texture')return 'color';
    if(props.target.kind==='model')return 'vector3';
    return entry.value?icons[entry.value.kind]:'layers';
  }
  if(props.target.mode==='entry')return entry.value?icons[entry.value.kind]:'layers';
  return props.target.icon??'layers';
});
const headLabel=computed(()=>{
  if(entry.value?.editorName || entry.value?.gameName)return entry.value.label;
  if(props.target.mode==='native')return subEditor?.kind?plugin(subEditor.biome?'biome':subEditor.kind).label:l.value.linkedEditing;
  if(props.target.mode==='asset'||props.target.mode==='entry')return entry.value?plugin(entry.value.kind).label:l.value.linkedEditing;
  return props.target.type||l.value.linkedEditing;
});
const shortId=computed(()=>{
  if(props.target.mode==='native')return subEditor?.id||entry.value?.id||props.target.path.split('/').at(-1)||props.target.path;
  if(props.target.mode==='asset'||props.target.mode==='entry')return entry.value?.id||entry.value?.label||props.target.path.split('/').at(-1)||props.target.path;
  return props.target.id;
});
const canOpenTab=computed(()=>{
  if(props.target.mode==='native')return true;
  if(props.target.mode==='asset')return !['texture','audio','model'].includes(props.target.kind);
  return props.target.mode==='entry'&&!!entry.value;
});
const canOpenSource=computed(()=>{
  if(props.target.mode==='native')return true;
  if(props.target.mode==='asset')return !['texture','audio'].includes(props.target.kind);
  return props.target.mode==='entry'&&!!entry.value&&entry.value.kind!=='structure';
});

const entryPreviewPath=computed(()=>{
  const e=entry.value;
  if(!e||!host)return '';
  if(e.kind==='texture'||e.kind==='model'||e.kind==='block')return e.path;
  if(e.particleTexture)return e.particleTexture;
  if(e.clientModel?.texture)return e.clientModel.texture;
  if(e.icon&&Object.hasOwn(host.catalog.value.icons,e.icon))return host.catalog.value.icons[e.icon];
  return '';
});
const entryModelRef=computed(()=>{
  const e=entry.value;
  if(!e)return undefined;
  if(e.kind==='model'&&e.id)return {path:e.path,geometry:e.id};
  if(e.clientModel?.geometry)return {path:e.clientModel.geometry,geometry:e.clientModel.identifier};
  return undefined;
});
const originText=computed(()=>{
  if(props.target.mode!=='choice'||!props.target.origin)return '';
  return props.target.origin==='project'?l.value.subOriginProject
    :props.target.origin==='dependency'?l.value.subOriginDependency:l.value.subOriginVanilla;
});
const structureDims=computed(()=>{
  const s=entry.value?.structure;
  if(!s)return '';
  return s.size.join(' × ');
});
</script>
<template>
  <section v-if="host" class="sub-frame" :data-sub-inspector="targetPath||shortId" :data-sub-mode="target.mode" :data-sub-level="depth"
    :style="{'--sub-color':color}">
    <div v-if="isCycle" class="sub-cycle">
      <LIcon name="link"/>
      <code :title="l.subCycle">{{ shortId }}</code>
      <LButton v-if="targetPath" icon="arrowUpRight" icon-only variant="subtle" :title="l.linkedOpen" :label="l.linkedOpen"
        @click="host.open(targetPath)"/>
    </div>
    <template v-else>
      <header class="sub-head">
        <ResourceIcon v-if="target.mode==='choice'" :item="target"/>
        <LIcon v-else :name="headIcon"/>
        <div class="sub-title">
          <strong>
            {{ headLabel }}
            <i v-if="doc?.dirty" class="sub-dirty" :title="l.dirty"/>
          </strong>
          <code :title="targetPath||shortId">{{ shortId }}</code>
        </div>
        <div class="sub-tools">
          <LButton v-if="doc?.dirty" icon="reset" icon-only variant="subtle" :disabled="doc.external||doc.saving"
            :title="l.undo" :label="l.undo" data-sub-undo @click="host.docs.undoDocument(doc,'undo')"/>
          <LButton v-if="targetPath&&target.mode!=='native'" icon="folder" icon-only variant="subtle"
            :title="t('workbench.locate')" :label="t('workbench.locate')" data-sub-locate @click="host.locate(targetPath)"/>
          <LButton v-if="targetPath&&canOpenTab" icon="arrowUpRight" icon-only variant="subtle"
            :title="l.linkedOpen" :label="l.linkedOpen" data-sub-open-tab @click="host.open(targetPath)"/>
          <LButton v-if="targetPath&&canOpenSource" icon="code" icon-only variant="subtle"
            :title="t('workbench.source')" :label="t('workbench.source')" data-sub-source @click="host.source(targetPath)"/>
          <LButton v-if="target.mode==='choice'" icon="folder" icon-only variant="subtle"
            :title="l.subBrowse" :label="l.subBrowse" data-sub-replace @click="emit('browse')"/>
        </div>
      </header>

      <!-- Mode 1: Editable Native Metadata Resource -->
      <template v-if="target.mode==='native'">
        <div v-if="doc?.external" class="sub-warn" role="alert">
          <span>{{ l.linkedConflict }}</span>
          <LButton variant="subtle" @click="host.docs.reload(doc)">{{ t('workbench.reload') }}</LButton>
        </div>
        <p v-else-if="error" class="sub-warn" role="alert">{{ display(error) }}</p>
        <p v-else-if="loading&&!subEditor?.data" class="sub-muted">{{ l.loading }}…</p>
        <div v-else-if="subEditor?.active" class="sub-body">
          <NativeInspector embedded :editor="subEditor" :ui="host.ui" :target="host.project.version"
            @open="host?.open($event)" @source="host?.source(target.path)" @create="(k,id)=>host?.create(k,id)"/>
        </div>
      </template>

      <!-- Mode 2: Local Asset (Texture / 3D Model / Audio / Animation / Controller) -->
      <div v-else-if="target.mode==='asset'&&entry" class="sub-body">
        <AssetInspector embedded :session="host.session" :entry="entry" :catalog="host.catalog.value"
          :disk="assetDisk" :error="assetError" :busy="false" :bindable="false" :bound="false"
          :reimport="host.reimport" @locate="host?.locate($event)" @close="emit('close')"/>
      </div>

      <!-- Mode 3: Other Local Project Entry (Entity / Block / Item / Particle / Structure / Loot / etc.) -->
      <div v-else-if="target.mode==='entry'&&entry" class="sub-card">
        <div v-if="entryPreviewPath||entryModelRef" class="sub-thumb">
          <Thumbnail :path="entryPreviewPath||entry.path" :model-ref="entryModelRef" :block-preview="entry.kind==='block'" :fallback="headIcon"/>
        </div>
        <div class="sub-props">
          <LPropertyRow v-if="entry.id" :label="t('scene.identifier')">
            <code class="sub-val" :title="entry.id">{{ entry.id }}</code>
          </LPropertyRow>
          <LPropertyRow v-if="structureDims" :label="l.dimensions">
            <code class="sub-val">{{ structureDims }}</code>
          </LPropertyRow>
          <LPropertyRow v-if="entry.itemTags?.length" :label="l.subTags">
            <code class="sub-val">{{ entry.itemTags.join(', ') }}</code>
          </LPropertyRow>
          <p v-if="entry.issue" class="sub-warn" role="alert">{{ display(entry.issue) }}</p>
        </div>
      </div>

      <!-- Mode 4: Built-in / Vanilla / Dependency / Virtual Choice -->
      <div v-else-if="target.mode==='choice'" class="sub-card">
        <div v-if="target.preview||target.thumbnail" class="sub-thumb">
          <Thumbnail v-if="target.preview" :path="typeof target.preview==='string'?target.preview:target.preview.path"
            :model-ref="typeof target.preview==='object'?target.preview:undefined" :block-preview="target.kind==='block'" :fallback="target.icon"/>
          <img v-else-if="target.thumbnail" class="sub-img" :class="{baked:target.baked}" :src="target.thumbnail" draggable="false" alt=""/>
        </div>
        <div class="sub-props">
          <LPropertyRow :label="t('scene.identifier')">
            <code class="sub-val" :title="target.id">{{ target.id }}</code>
          </LPropertyRow>
          <LPropertyRow v-if="originText" :label="l.subOrigin">
            <code class="sub-val">{{ originText }}</code>
          </LPropertyRow>
          <LPropertyRow v-if="target.packName" :label="l.subPack">
            <code class="sub-val" :title="target.packName">{{ target.packName }}</code>
          </LPropertyRow>
          <LPropertyRow v-if="target.tags?.length" :label="l.subTags">
            <code class="sub-val">{{ target.tags.join(', ') }}</code>
          </LPropertyRow>
        </div>
      </div>
    </template>
  </section>
</template>
<style scoped>
.sub-frame{grid-column:1 / -1;display:grid;gap:5px;min-width:0;padding:5px;border:2px solid color-mix(in srgb,var(--sub-color) 78%,transparent);border-top:0;border-radius:0 0 6px 6px;background:color-mix(in srgb,var(--sub-color) 7%,var(--canvas));animation:sub-in .14s ease-out}
@keyframes sub-in{from{opacity:0;transform:translateY(-3px)}}
.sub-head{display:flex;align-items:center;gap:5px;padding:4px 6px;border-radius:4px;background:color-mix(in srgb,var(--sub-color) 16%,var(--l-surface));min-width:0}
.sub-head>.l-icon{color:var(--sub-color);flex:none}
.sub-title{display:grid;min-width:0;flex:1;gap:1px}
.sub-title strong{display:flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;color:var(--l-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub-title code{font:10.5px/1.35 var(--l-mono);color:var(--l-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sub-dirty{width:6px;height:6px;border-radius:50%;background:var(--sub-color);flex:none}
.sub-tools{display:flex;align-items:center;gap:2px;flex:none}
.sub-body{min-width:0;display:grid;gap:4px}
.sub-card{display:grid;gap:6px;min-width:0}
.sub-thumb{display:grid;place-items:center;height:84px;border:1px solid var(--l-line);border-radius:4px;background:repeating-conic-gradient(var(--l-line) 0 25%,transparent 0 50%) center/16px 16px var(--canvas);overflow:hidden}
.sub-thumb :deep(.thumbnail){width:68px;height:68px}
.sub-img{width:64px;height:64px;object-fit:contain;image-rendering:pixelated}
.sub-img.baked{image-rendering:auto}
.sub-props{display:grid;gap:2px;min-width:0}
.sub-val{display:block;font:11.5px/1.45 var(--l-mono);color:var(--l-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;user-select:text;padding:2px 0}
.sub-cycle{display:flex;align-items:center;gap:6px;padding:4px 6px;font-size:11.5px;color:var(--l-text-2)}
.sub-cycle>.l-icon{color:var(--sub-color);flex:none}
.sub-cycle>span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sub-cycle code{font:11px var(--l-mono);color:var(--l-text)}
.sub-warn{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;color:var(--l-accent-amber);margin:0;padding:2px 4px}
.sub-muted{font-size:11.5px;color:var(--l-text-2);margin:0;padding:2px 4px}
</style>
