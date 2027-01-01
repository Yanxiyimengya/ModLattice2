<script setup lang="ts">
import {computed,ref,shallowReactive,shallowRef,watch} from 'vue';
import {LButton,LDialog,LInput,LSelect} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import ResourceGrid from '../resources/ResourceGrid.vue';
import ResourceIcon from '../resources/ResourceIcon.vue';
import {makeProvider,select as query,type Choice} from '../resources/selection';
import {localImage,referencePack} from './uiReference';
import {uiLibrary} from '../../../electron/platforms/bedrock/native/uiScene';
import type {UIEditor} from './uiEditor';

const p=defineProps<{ui:UIEditor;locked:boolean}>();
const u=p.ui;
const show=ref(false),folder=ref<HTMLInputElement>(),filter=ref(''),local=ref('project'),hover=ref(''),invalid=ref(false);
const source=computed(()=>[
  {value:'project',label:t('ui.project')+' ('+u.textures.length+')'},
  {value:'local',label:t('ui.local')+' ('+u.reference.size+')'}
]);
const provider=computed(()=>{
  const project=u.textures.map(id=>{
    const texture=u.assets.textures.get(id);
    return {id,name:texture?.editorName??id,kind:'texture',type:'texture',origin:'project' as const,preview:texture?.path};
  });
  const mounted=[...u.reference.keys()].sort().map(id=>({id,name:id,kind:'texture',type:'texture',origin:'dependency' as const}));
  return makeProvider<Choice>([...project,...mounted]);
});
const entries=computed(()=>query(provider.value.rows,{origins:[local.value==='local'?'dependency':'project']},filter.value));
const visible=shallowRef<readonly Choice[]>([]),images=shallowReactive(new Map<string,string>());
const describe=(row:Choice)=>row.name===row.id?row.id:row.name+' / '+row.id;
const tileAttrs=(row:Choice)=>({'data-ui-pick':row.id});
const grid=ref<{reset:()=>void}>();
watch([local,filter,show],()=>{hover.value='';grid.value?.reset()});
watch([visible,show,local,()=>u.reference],async([rows,open,source,reference],previous,cleanup)=>{
  if(reference!==previous[3] || !open || source!=='local')images.clear();
  if(!open || source!=='local')return;
  // Keep only the current window, sharing decoded files across overlapping rows.
  const wanted=new Set(rows.map(row=>row.id));
  for(const id of images.keys())if(!wanted.has(id))images.delete(id);
  let stale=false;
  cleanup(()=>{stale=true});
  for(const id of wanted){
    const asset=reference.get(id);
    if(!asset || images.has(id))continue;
    try{
      const image=await localImage(asset.png);
      if(!stale)images.set(id,image);
    }catch{/* Invalid or expired local selection. */}
    if(stale)return;
  }
});
function disabled(row:Choice){
  return p.locked||!!u.selected?.readOnly||provider.value.exact(row.id)?.origin!==row.origin||
    (row.origin==='dependency'&&!images.has(row.id));
}
const busy=ref(false);
async function mount(){
  const files=folder.value?.files;
  if(!files?.length)return;
  busy.value=true;
  try{
    const {textures,library}=await referencePack(files);
    invalid.value=textures.size===0;
    if(!invalid.value){
      u.reference=textures;u.library=library;
      local.value='local';filter.value='';
    }
  }catch{invalid.value=true}
  finally{busy.value=false;if(folder.value)folder.value.value=''}
}
function release(){
  u.reference=new Map();u.library=uiLibrary([]);local.value='project';
}
function select(row:Choice){
  if(!disabled(row) && u.chooseImage(row.id))show.value=false;
}
</script>
<template>
  <LButton icon="colorRectangle" data-ui-gallery variant="subtle" @click="show=true">{{ t('ui.gallery') }}</LButton>
  <LDialog v-model="show" :title="t('ui.gallery')" class="ui-gallery">
    <div class="gallery" data-ui-palette>
      <div class="tools">
        <LSelect :label="t('ui.gallery')" v-model="local" :options="source"/>
        <LInput data-ui-search type="search" icon="search" :label="t('ui.find')" :placeholder="t('ui.find')" v-model="filter"/>
      </div>
      <ResourceGrid v-if="show" ref="grid" :entries="entries" :size="48" :label="describe"
        :disabled="disabled" :tile-attrs="tileAttrs" @visible="visible=$event" @choose="select" @hover="hover=$event">
        <template #default="{row}"><ResourceIcon :item="row.preview?row:{...row,thumbnail:images.get(row.id)}" eager/></template>
        <template #empty>{{ t('loot.noMatch') }}</template>
      </ResourceGrid>
      <code :title="hover" :innerText="provider.exact(hover)?.name??hover"/>
      <div class="tools">
        <input type="file" ref="folder" webkitdirectory multiple hidden data-ui-local @change="mount"/>
        <LButton icon="folder" :disabled="busy" @click="folder?.click()">{{ t(busy?'ui.loading':'ui.library') }}</LButton>
        <LButton v-if="u.reference.size" :disabled="busy" icon="close" icon-only :label="t('ui.release')" :title="t('ui.release')" @click="release"/>
        <small v-if="u.library.definitions.size" data-ui-library>{{ t('ui.templatesLoaded') }} ({{ u.library.definitions.size }})</small>
        <span class="space"/>
        <small>{{ entries.length }}</small>
      </div>
      <small v-if="invalid" role="alert">{{ t('ui.noPNG') }}</small>
    </div>
  </LDialog>
</template>
<style scoped>
:global(dialog.ui-gallery){width:var(--l-dialog-lg)}
.gallery{display:grid;gap:10px;grid-template-columns:minmax(0,1fr);min-width:0}
.tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.space,[data-ui-search]{flex:1;min-width:0}
.tray{height:clamp(220px,46dvh,560px)}
code{font:12px var(--l-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-height:16px}
small{color:var(--l-text-2)}
</style>
