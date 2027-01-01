<script setup lang="ts">
import {computed,ref,watchEffect} from 'vue';
import {LButton,LInput,LPropertyRow,LSelect,LSwitch,LVector,LNumber} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {drawSprite} from '../design2d/paint';
import type {UIEditor} from './uiEditor';
import type {NativeEditor} from './editor';
const p=defineProps<{ui:UIEditor;editor:NativeEditor}>();
defineEmits<{open:[path:string]}>();
const u=p.ui,e=p.editor;
const body=computed(()=>e.data?.body??{});
const files=computed<string[]>(()=>Array.isArray(body.value.ui_defs)?body.value.ui_defs.filter((x:unknown)=>typeof x==='string'):[]);
const options=computed(()=>u.screenNames.filter(x=>!files.value.includes(x)).map(value=>({value,label:value})));
const rows=computed(()=>Object.keys(body.value).filter(k=>k.startsWith('$')));
const file=ref(''),name=ref('$'),value=ref(''),canvas=ref<HTMLCanvasElement>();
const image=computed(()=>u.images.get(u.keys[0]));
watchEffect(()=>{
  const c=canvas.value?.getContext('2d'),s=image.value;
  if(!c||!s)return;
  c.clearRect(0,0,320,96);
  const k=Math.min(80/s.width,80/s.height);
  c.imageSmoothingEnabled=false;
  c.drawImage(s.source,48-s.width*k/2,48-s.height*k/2,s.width*k,s.height*k);
  c.translate(105,12);
  drawSprite(c,s,{key:u.keys[0]},206,72);
  c.resetTransform();
},{flush:'post'});
function update(k:string,ev:Event){
  const input=ev.target as HTMLInputElement;
  const ok=e.kind==='uiTexture'?u.apply({action:'slice',valueJson:'{"'+k+'":'+input.value+'}'}):
    u.apply({action:'variable',name:k,valueJson:input.value});
  if(!ok)input.value=JSON.stringify(body.value[k]??'');
}
function variable(){
  if(u.apply({action:'variable',name:name.value,valueJson:value.value})){name.value='$';value.value=''}
}
</script>
<template>
  <section data-ui-settings>
    <template v-if="e.kind==='uiDefs'">
      <h3>{{ t('ui.list') }}</h3>
      <div v-if="options.length" class="row">
        <LSelect data-ui-files v-model="file" :options="[{value:'',label:t('ui.chooseFile')},...options]" :label="t('ui.list')"/>
        <LButton data-ui-add-file icon="plus" :disabled="e.locked||!options.some(o=>o.value===file)" @click="u.apply({action:'register',name:file})&&(file='')">{{ t('ui.register') }}</LButton>
      </div>
      <div v-for="(item,i) in files" :key="i" class="row">
        <LButton v-if="u.screenNames.includes(item)" icon="link" variant="subtle" @click="$emit('open',e.catalog.roots.rp+item)">{{ item }}</LButton>
        <code v-else>{{ item }}</code>
        <LButton v-if="i" variant="subtle" icon="chevronDown" style="transform:rotate(180deg)" icon-only :disabled="e.locked||files.length!==body.ui_defs.length" :label="t('native.moveEarlier')" @click="e.reorder(['ui_defs'],i,i-1,e.state!.version)"/>
        <LButton v-if="i<files.length-1" variant="subtle" icon="chevronDown" icon-only :disabled="e.locked||files.length!==body.ui_defs.length" :label="t('native.moveLater')" @click="e.reorder(['ui_defs'],i,i+1,e.state!.version)"/>
        <LButton variant="subtle" :disabled="e.locked" icon-only icon="trash" :label="t('ui.remove')" @click="u.apply({action:'unregister',name:item})"/>
      </div>
    </template>
    <template v-if="e.kind==='uiVariables'">
      <h3>{{ t('ui.global') }}</h3>
      <div class="row">
        <LInput v-model="name" data-ui-var :label="t('ui.variable')" :placeholder="t('ui.variable')"/>
        <LInput v-model="value" data-ui-value :label="t('ui.value')" :placeholder="t('ui.value')"/>
        <LButton icon="plus" data-ui-add-var :disabled="e.locked||rows.includes(name)||name.length<2||!value" @click="variable">{{ t('ui.newVar') }}</LButton>
      </div>
      <div v-for="k in rows" :key="k" class="row">
        <code>{{ k }}</code>
        <LSwitch v-if="typeof body[k]==='boolean'" hide-label :label="k" :disabled="e.locked" :model-value="body[k]" @update:model-value="u.apply({action:'variable',name:k,valueJson:JSON.stringify($event)})"/>
        <LNumber :min="-Number.MAX_SAFE_INTEGER" :max="Number.MAX_SAFE_INTEGER" v-else-if="typeof body[k]==='number'&&Number.isSafeInteger(body[k])" :label="k" :disabled="e.locked" :model-value="body[k]" @update:model-value="u.apply({action:'variable',name:k,valueJson:JSON.stringify($event)})"/>
        <LInput v-else :label="k" :disabled="e.locked" :model-value="JSON.stringify(body[k])" @change="update(k,$event)"/>
        <LButton icon="trash" icon-only variant="subtle" :disabled="e.locked" :label="t('ui.remove')" @click="u.apply({action:'variable',name:k,clear:true})"/>
      </div>
    </template>
    <template v-if="e.kind==='uiTexture'">
      <h3>{{ t('ui.slice') }}</h3>
      <canvas v-if="image" ref="canvas" width="320" height="96" :aria-label="t('ui.preview')"/>
      <small v-else>{{ t('ui.noTexture') }}</small>
      <template v-if="!Array.isArray(body.frames)">
        <LPropertyRow :label="t('native.baseSize')">
          <LVector v-if="Array.isArray(body.base_size)&&body.base_size.length===2&&body.base_size.every(Number.isInteger)" :label="t('native.baseSize')" :disabled="e.locked" :model-value="[body.base_size[0],body.base_size[1]]" :min="1" :precision="0" @update:model-value="u.apply({action:'slice',valueJson:JSON.stringify({base_size:$event})})"/>
          <LInput v-else :label="t('native.baseSize')" :disabled="e.locked" :model-value="JSON.stringify(body.base_size??[image?.width??16,image?.height??16])" @change="update('base_size',$event)"/>
        </LPropertyRow>
        <LPropertyRow :label="t('ui.border')">
          <LInput data-ui-border :label="t('ui.border')" :disabled="e.locked" :model-value="JSON.stringify(body.nineslice_size??0)" @change="update('nineslice_size',$event)"/>
        </LPropertyRow>
        <LPropertyRow :label="t('ui.tiled')">
          <LSwitch hide-label :label="t('ui.tiled')" :disabled="e.locked" :model-value="body.tiled===true" @update:model-value="u.apply({action:'slice',valueJson:JSON.stringify({tiled:$event})})"/>
        </LPropertyRow>
      </template>
    </template>
  </section>
</template>
<style scoped>
section{display:grid;gap:8px;min-width:0}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.row>:first-child,.row>code,.row>:deep(.l-input){flex:1;min-width:90px;overflow-wrap:anywhere;justify-content:start}
canvas{max-width:100%;width:480px;image-rendering:pixelated;background:var(--l-line);border-radius:4px}
small{color:var(--l-accent-amber)}
</style>
