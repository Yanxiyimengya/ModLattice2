<script setup lang="ts">
import {computed} from 'vue';
import {LButton,LMenu,LNumber,LSelect,type MenuItem} from 'lattice-ui';
import {changeView,steps,viewOptions as prefs} from '../design2d/preferences';
import {t,display} from '../../../electron/i18n';
import DesignCanvas from '../design2d/DesignCanvas.vue';
import UIGallery from './UIGallery.vue';
import UIRuntime from './UIRuntime.vue';
import UIPreviewData from './UIPreviewData.vue';
import type {NativeEditor} from './editor';
import type {UIEditor} from './uiEditor';
const p=defineProps<{ui:UIEditor;editor:NativeEditor}>();
const emit=defineEmits<{scene:[];inspector:[];source:[];rename:[];createDefs:[];open:[path:string]}>();
const u=p.ui;
const viewMenu=computed<MenuItem[]>(()=>{
  const check=(id:'grid'|'snap'|'outlines'|'origin'):MenuItem=>({
    id,label:t(id==='origin'?'ui.axisOrigin':`ui.${id}`),icon:prefs[id]?'check':undefined});
  return [check('grid'),check('snap'),
    {id:'spacing',label:t('ui.gridStep')+' '+prefs.step+' px',children:steps.map(step=>({
      id:'step:'+step,label:step+' px',icon:prefs.step===step?'check':undefined}))},
    {id:'helpers',separator:true,label:''},check('outlines'),check('origin'),
    {id:'defaults',separator:true,label:''},{id:'reset',icon:'reset',label:t('ui.resetView')}];
});
const options=computed(()=>u.scene.roots.map(n=>({value:n.id,label:n.name})));
function dimension(k:'width'|'height',v:number){u.state[k]=Math.round(v);u.state.camera=undefined}
</script>
<template>
  <div class="ui-editor" data-native-workspace data-ui-workspace :data-ui-mode="u.scene.mode"
    :data-ui-cells="u.scene.stats.cells" :data-ui-instances="u.scene.stats.instances" :data-ui-missing="u.missing.length">
    <div v-if="!editor.data" class="invalid-item">
      <p>{{ editor.state?.error?display(editor.state.error):t('ui.bad') }}</p>
      <LButton icon="code" @click="emit('source')">{{ t('ui.source') }}</LButton>
    </div>
    <template v-else>
      <div class="tools">
        <LButton icon="layers" variant="subtle" icon-only data-ui-scene :label="t('ui.showScene')" @click="emit('scene')"/>
        <LSelect v-if="options.length" data-ui-root :options="options" :model-value="u.root?.id??''" :label="t('ui.pickRoot')" @update:model-value="u.select($event,false)"/>
        <UIGallery :ui="ui" :locked="editor.locked"/>
        <UIPreviewData :ui="ui"/>
        <UIRuntime :ui="u" :editor="editor" @create-defs="emit('createDefs')" @open="emit('open',$event)"/>
        <LMenu :items="viewMenu" :label="t('ui.view')" @select="changeView">
          <template #trigger="{toggle,opened}">
            <LButton variant="subtle" data-ui-view icon="chevronDown" :aria-expanded="opened" @click="toggle">{{ t('ui.view') }}</LButton>
          </template>
        </LMenu>
        <span class="spacer"/>
        <LNumber :label="t('ui.dimensions')+' W'" data-ui-width :min="64" :max="1920" :model-value="u.state.width" @update:model-value="dimension('width',$event)"/>
        <small>×</small>
        <LNumber :label="t('ui.dimensions')+' H'" data-ui-height :min="48" :max="1080" :model-value="u.state.height" @update:model-value="dimension('height',$event)"/>
        <LButton icon="sliders" icon-only variant="subtle" :label="t('ui.showInspector')" :title="t('ui.showInspector')" @click="emit('inspector')"/>
      </div>
      <DesignCanvas v-model:camera="u.state.camera" :width="u.state.width" :height="u.state.height" :roots="u.roots"
        :selected="u.viewSelection" :images="u.images" :locked="editor.locked" :revision="u.revision"
        :is-locked="u.marks.locked" :is-grouped="u.marks.grouped"
        :word="k=>t(`ui.${k}`)" @select="u.select" @frame="u.frame" @command="u.command" @drop="u.drop" @rename="emit('rename')">
        <template #status>
          <span v-if="u.loading">{{ t('ui.loading') }}</span>
          <span v-else-if="u.missing.length" :title="u.missing.join(', ')" class="warn">{{ t('ui.noTexture') }} ({{ u.missing.length }})</span>
          <span v-else-if="u.scene.warnings.size || u.sources?.partial || u.scene.mode!=='none'" class="warn">≈</span>
        </template>
      </DesignCanvas>
      <div v-if="!u.root" class="add">
        <LButton icon="plus" @click="u.add('panel',true)" :disabled="editor.locked">{{ t('ui.addRoot') }}</LButton>
      </div>
    </template>
  </div>
</template>
<style scoped>
.ui-editor{position:relative;display:flex;flex:1;flex-direction:column;min-height:0;min-width:0;overflow:hidden}
.tools{display:flex;align-items:center;flex-wrap:wrap;gap:5px;padding:5px 8px;--l-control-h:26px;border-bottom:1px solid var(--l-line)}
.spacer{flex:1}
[data-ui-root]{width:clamp(80px,16%,160px)}
[data-ui-width],[data-ui-height]{width:106px}
.add{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}
.warn{color:var(--l-accent-amber);overflow:hidden;text-overflow:ellipsis;cursor:help}
</style>
