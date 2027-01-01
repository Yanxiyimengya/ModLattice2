<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LButton, LRange, LPropertyRow, LSwitch } from 'lattice-ui';
import IconButton from './IconButton.vue';
import LayerThumbnail from './LayerThumbnail.vue';
import PixelPalette from './PixelPalette.vue';
import { labels } from './tools';
import type { PixelModel } from './model';
const props=defineProps<{model:PixelModel}>();
const l=computed(labels);
const figure=computed(()=>['rectangle','ellipse'].includes(props.model.tool));
const hasBrush=computed(()=>['pencil','eraser','line'].includes(props.model.tool)||figure.value&&!props.model.filled);
const layers=computed(()=>props.model.layers.map((layer,index)=>({layer,index})).reverse());
const angle=ref('');
const degrees=computed(()=>Number(angle.value.trim()));
const validAngle=computed(()=>Number.isFinite(degrees.value)&&degrees.value%360!==0);
watch(()=>props.model.selection,()=>{angle.value='';});
function rotate(){
  if(!validAngle.value||!props.model.drawable)return;
  props.model.rotate(degrees.value);
  angle.value='';
}
</script>
<template>
  <section class="pixel-properties" data-pixel-inspector>
    <div class="row stats">
      <output>{{ model.width }} × {{ model.height }} px</output>
      <output v-if="model.cursor">X {{ model.cursor.x }}　Y {{ model.cursor.y }}</output>
      <span class="gap"/>
      <IconButton name="undo" data-pixel-undo shortcut="Ctrl+Z" :disabled="!model.canUndo" @click="model.history(false)"/>
      <IconButton name="redo" data-pixel-redo shortcut="Ctrl+Y" :disabled="!model.canRedo" @click="model.history(true)"/>
    </div>
    <PixelPalette :model="model"/>
    <div v-if="figure||hasBrush||model.tool==='wand'||model.tool==='bucket'" class="settings">
      <LPropertyRow v-if="hasBrush" :label="l.size">
        <LRange v-model="model.size" :label="l.size" :min="1" :max="64" :step="1" unit="px"/>
      </LPropertyRow>
      <div v-if="figure||hasBrush" class="row">
        <template v-if="figure">
          <IconButton name="outline" :pressed="!model.filled" @click="model.filled=false"/>
          <IconButton name="filled" data-pixel-filled :pressed="model.filled" @click="model.filled=true"/>
        </template>
        <template v-else>
          <IconButton name="square" :pressed="!model.round" @click="model.round=false"/>
          <IconButton name="round" :pressed="model.round" @click="model.round=true"/>
          <IconButton v-if="model.tool!=='line'" name="perfect" data-pixel-perfect shortcut="P" :pressed="model.perfect" @click="model.perfect=!model.perfect"/>
        </template>
        <span class="gap"/>
        <IconButton name="mirrorX" :pressed="model.mirrorX" @click="model.mirrorX=!model.mirrorX"/>
        <IconButton name="mirrorY" :pressed="model.mirrorY" @click="model.mirrorY=!model.mirrorY"/>
      </div>
      <template v-else>
        <LPropertyRow :label="l.tolerance"><LRange v-model="model.tolerance" :label="l.tolerance" :min="0" :max="255" :step="1"/></LPropertyRow>
        <LPropertyRow :label="l.contiguous"><LSwitch v-model="model.contiguous" :label="l.contiguous" hide-label/></LPropertyRow>
      </template>
    </div>
    <div class="settings operations">
      <div class="row">
        <IconButton name="selectAll" shortcut="Ctrl+A" @click="model.command('selectAll')"/>
        <IconButton name="deselect" shortcut="Ctrl+D" :disabled="!model.selection" @click="model.command('deselect')"/>
        <span class="gap"/>
        <IconButton v-for="kind in (['flipX','flipY'] as const)" :key="kind" :name="kind" :data-pixel-transform="kind"
          :disabled="!model.drawable" @click="model.transform(kind)"/>
        <IconButton v-if="model.selection" name="rotateBack" data-pixel-ccw :disabled="!model.drawable" @click="model.rotate(-90)"/>
        <IconButton name="rotate" data-pixel-transform="rotate" :disabled="!model.drawable" @click="model.rotate(90)"/>
      </div>
      <div v-if="model.selection" class="row rotation">
        <output class="area">{{ model.selection.width }} × {{ model.selection.height }}</output>
        <span class="gap"/>
        <label class="l-control l-field">
          <input v-model="angle" type="text" inputmode="decimal" :aria-label="l.angle" :title="l.angle" data-pixel-angle
            :disabled="!model.drawable" placeholder="0" maxlength="9" @keydown.enter.prevent="rotate" @keydown.esc.stop="angle=''"/>°
        </label>
        <IconButton name="applyAngle" data-pixel-apply-angle :disabled="!model.drawable||!validAngle" @click="rotate"/>
      </div>
      <div class="row">
        <IconButton name="cut" shortcut="Ctrl+X" :disabled="!model.drawable" @click="model.command('cut')"/>
        <IconButton name="copy" shortcut="Ctrl+C" @click="model.command('copy')"/>
        <IconButton name="paste" shortcut="Ctrl+V" :disabled="!model.drawable||!model.clipboard.clip" @click="model.command('paste')"/>
        <span class="gap"/>
        <IconButton name="fill" :disabled="!model.drawable" @click="model.command('fill')"/>
        <IconButton name="delete" shortcut="Del" :disabled="!model.drawable" @click="model.command('delete')"/>
      </div>
    </div>
    <div class="settings">
      <div class="row layer-tools">
        <span class="stack" :title="l.flatten" :aria-label="l.flatten" role="img">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>
        </span>
        <span class="gap"/>
        <IconButton name="add" data-pixel-layer="add" :disabled="model.locked||!model.canAdd" @click="model.layerAction('add')"/>
        <IconButton name="duplicate" :disabled="model.locked||!model.canAdd" @click="model.layerAction('duplicate')"/>
        <IconButton name="up" :disabled="model.locked||model.active===model.layers.length-1" @click="model.layerAction('up')"/>
        <IconButton name="down" :disabled="model.locked||!model.active" @click="model.layerAction('down')"/>
        <IconButton name="merge" data-pixel-layer="merge" :disabled="!model.drawable||!model.layers[model.active-1]?.visible" @click="model.layerAction('merge')"/>
        <IconButton name="remove" :disabled="model.locked||model.layers.length===1" @click="model.layerAction('remove')"/>
      </div>
      <LPropertyRow :label="l.opacity">
        <LRange :key="model.layer.id" :model-value="model.layer.opacity" :disabled="model.locked" :label="l.opacity" unit="%"
          @update:model-value="model.update(model.active,{opacity:$event})"/>
      </LPropertyRow>
      <div class="layers" :title="l.flatten">
        <div v-for="{layer,index} in layers" :key="layer.id" class="row layer" :class="{active:index===model.active}" :data-pixel-layer-id="layer.id">
          <IconButton :name="layer.visible?'hide':'show'" :disabled="model.locked" @click="model.update(index,{visible:!layer.visible})"/>
          <LButton variant="subtle" :disabled="model.busy" :aria-pressed="index===model.active" @click="model.active=index">
            <LayerThumbnail :layer="layer" :width="model.width" :height="model.height"/>
            {{ l.layer }} {{ layer.id }}
            <span class="gap"/><output v-if="layer.opacity!==100">{{ layer.opacity }}%</output>
          </LButton>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.pixel-properties{padding:0 3px 9px;display:grid;grid-template-columns:minmax(0,1fr);gap:6px;--l-control-h:26px;--icon-size:16px}
.row{display:flex;align-items:center;gap:2px;min-width:0;flex-wrap:wrap}
.gap{flex:1}
.stats{gap:3px;flex-wrap:nowrap}
output{color:var(--l-text-2);font:11.5px var(--l-mono);white-space:nowrap;min-width:0}
.stats output+output{margin-left:8px;overflow:hidden;text-overflow:ellipsis}
.rotation .l-field{width:84px;color:var(--l-text-2);padding-inline:6px;gap:3px}
.rotation input{min-width:0;width:100%;padding:0;border:none;outline:none;background:transparent;text-align:right;font:12px var(--l-mono);color:var(--l-text)}
.settings{border-top:1px solid var(--l-line);display:grid;grid-template-columns:minmax(0,1fr);gap:4px;padding-top:6px}
.settings :deep(.l-property-row){--l-property-label-width:clamp(58px,29cqw,86px)}
.stack{width:24px;display:grid;place-items:center;color:var(--l-text-2);cursor:help}
.layers:has(>:nth-child(4)){max-height:clamp(110px,35cqh,280px);overflow:hidden auto;scrollbar-width:thin}
.layer{padding:2px 1px;border-radius:5px;flex-wrap:nowrap}
.layer.active{color:var(--l-accent);background:color-mix(in srgb,var(--l-accent) 11%,transparent)}
.layer>.l-button:last-child{min-width:0;flex:1;height:32px;justify-content:flex-start;gap:8px;font-size:12px;color:inherit}
@container l-inspector (width < 245px){.layer-tools,.operations{--l-control-h:23px}.stats output+output,.stack{display:none}.area{font-size:10px}}
</style>
