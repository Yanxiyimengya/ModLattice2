<script setup lang="ts">
import { t } from '../../../electron/i18n';
import ToolButton from './ToolButton.vue';
import type { ModelEditor } from './editor';
const {editor:m}=defineProps<{editor:ModelEditor;canEdit:boolean}>();
defineEmits<{newMotion:[];focus:[]}>();
const transforms=['select','position','rotation','scale','pivot'] as const;
const keys=['Q','W','E','R','P'];
</script>
<template>
  <div class="tool-dock" role="toolbar" :aria-label="t('voxel.edit')">
    <div>
      <template v-for="(name,i) in transforms" :key="name">
        <ToolButton v-if="name!=='pivot'||m.active" :name="name" :label="t(name==='scale'&&m.active?'voxel.size':`voxel.${name}`)+ ' · '+keys[i]"
          :active="m.tool===name" :disabled="name==='scale'&&m.active&&!m.cube" @click="m.choose(name)"/>
      </template>
      <i/>
      <ToolButton :name="m.local?'local':'global'" :label="t(m.local?'voxel.local':'voxel.global')" :active="m.local" @click="m.local=!m.local"/>
      <ToolButton name="snap" :label="t('voxel.snap')" :active="m.snap" @click="m.snap=!m.snap"/>
    </div>
    <div>
      <ToolButton name="skeleton" :label="t('voxel.skeleton')" :active="m.skeleton" @click="m.skeleton=!m.skeleton"/>
      <ToolButton name="wire" :label="t('voxel.wire')" :active="m.wire" @click="m.wire=!m.wire"/>
      <ToolButton name="focus" :label="t('voxel.focus')+' · F'" :disabled="m.active?!m.selected:!m.stage?.bone" @click="$emit('focus')"/>
      <ToolButton v-if="m.active" name="motion" :label="t('voxel.newClip')" @click="$emit('newMotion')"/>
      <ToolButton v-else-if="canEdit" name="cube" :label="t('voxel.edit')" @click="m.openModel"/>
    </div>
  </div>
</template>
<style scoped>
.tool-dock {position:absolute;top:12px;left:12px;z-index:2;display:flex;gap:6px;flex-wrap:wrap;max-width:calc(100% - 184px);--tool-size:30px;}
.tool-dock div {display:flex;align-items:center;padding:3px;border-radius:7px;background:color-mix(in srgb,var(--strip) 94%,transparent);box-shadow:0 0 0 1px var(--l-line),0 2px 8px #0001;}
i {width:1px;height:16px;margin:0 3px;background:var(--l-line-strong);}
@container (width < 570px) {
  .tool-dock {--tool-size:26px;max-width:calc(100% - 144px);top:9px;left:9px;}
}
@container (width < 475px) {
  .tool-dock {--tool-size:26px;max-width:calc(100% - 60px);top:auto;bottom:9px;left:9px;}
}
@container (height < 205px) {
  .tool-dock {--tool-size:23px;top:auto;bottom:5px;left:6px;max-width:calc(100% - 60px);}
}
:global(.preview:is([data-preset=first],[data-preset=third],[data-preset=wear],:has(.switches)) .tool-dock) {top:auto;bottom:10px;max-width:calc(100% - 76px);}
</style>
