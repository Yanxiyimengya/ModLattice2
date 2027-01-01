<script setup lang="ts">
import { LButton } from 'lattice-ui';
import { textureImport, type TextureFolder } from './resources/textureImport';
import { computed,inject,ref,watch,onBeforeUnmount } from 'vue';
import { t, display, diagnostic, type Text } from '../../electron/i18n';
import type { Entry } from '../../electron/platforms/bedrock/bedrock';
import ResourceBrowser from './resources/ResourceBrowser.vue';
import { assetProvider } from './resources/selection';

const props=defineProps<{ session:string; folder?:TextureFolder; model?:boolean; materialFor?:string; textures:Entry[]; active?:string }>();
const emit=defineEmits<{choose:[path:string]}>();
const file=ref<HTMLInputElement>();
const importLabel=computed(()=>t('studio.import',{kind:t('kind.texture')}));
const importFile=inject(textureImport);
const busy=ref(false), error=ref<Text>('');
let generation=0;
onBeforeUnmount(()=>generation++);
async function selected(){
  const image=file.value?.files?.[0];
  if(!image)return;
  file.value!.value='';
  if (!importFile || busy.value) return;
  busy.value=true;
  error.value='';
  const token=generation;
  try {
    const path=await importFile(image,props.folder??'items');
    if (token!==generation || !opened.value) return;
    emit('choose',path);
    opened.value=false;
  } catch (reason) {
    if (token===generation) error.value=diagnostic(reason);
  } finally { busy.value=false; }
}
const opened=defineModel<boolean>({required:true});
watch([opened,()=>props.model,()=>props.materialFor],()=>{
  generation++;
  error.value='';
},{flush:'sync'});
const provider=computed(()=>assetProvider(props.textures.filter(e=>e.kind===(props.model?'model':'texture'))));
</script>
<template>
  <ResourceBrowser v-if="opened" v-model="opened" grid :disabled="busy" :active="active" :provider="provider"
    :title="model?t('assets.pickModel'):materialFor?t('assets.pickMaterial'):t('preview.pick')"
    :search-label="model?t('assets.findModel'):t('assets.findTexture')" @choose="$emit('choose',$event)">
    <template v-if="!model && importFile" #tools>
      <input ref="file" type="file" hidden accept=".png,.tga" @change="selected"/>
      <LButton variant="subtle" icon="plus" :label="importLabel" :title="importLabel" data-import-texture :disabled="busy"
        @click="file?.click()">{{ busy?t('studio.busy'):importLabel }}</LButton>
    </template>
    <template #feedback><small v-if="error" role="alert">{{ display(error) }}</small></template>
  </ResourceBrowser>
</template>
<style scoped>
[role=alert] { font-size:12px; color:var(--l-accent-amber); overflow-wrap:anywhere; }
</style>
