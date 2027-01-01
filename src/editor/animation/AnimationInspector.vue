<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue';
import { LButton, LInput, LNumber, LPropertyGroup, LPropertyRow, LSelect, LSwitch, LTooltip } from 'lattice-ui';
import { channels, sampleTrack, type Component } from '../../../electron/platforms/bedrock/animation';
import { t } from '../../../electron/i18n';
import PreviewReference from '../PreviewReference.vue';
import type { AnimationEditor } from './editor';
const { editor: e } = defineProps<{editor:AnimationEditor}>();
defineEmits<{ source:[]; locate:[path:string] }>();
const axes = ['X','Y','Z'];
const parts = ['pre','post'] as const;
const inputMode = ref('');
const newBone = ref('');
const rejectedTime = ref(0);
const curveCursor=ref<SVGPathElement>();
// Moving the cursor should not patch every inspector field on every tick.
watchEffect(()=>curveCursor.value?.setAttribute('d','M'+(240*e.time/e.range)+' 0v84'));
watch(()=>e.path,()=>{newBone.value='';inputMode.value='';});
const loop = computed(() => [
  {value:'false',label:t('motion.once')}, {value:'true',label:t('motion.loop')},
  {value:'hold_on_last_frame',label:t('motion.hold')},
]);
const mode = computed(()=>e.keys.every(k=>k.interpolation===e.keys[0].interpolation)?e.keys[0]?.interpolation:'');
const interpolation = computed(() => [
  ...(!mode.value?[{value:'',label:'—',disabled:true}]:[]),
  {value:'linear',label:t('motion.linear')},
  ...(e.clip?.catmullrom ? [{value:'catmullrom',label:'Catmull–Rom'}] : []),
]);
const parent = computed(() => e.skeleton.find(b => b.name === e.bone)?.parent);
const earliest = computed(() => e.keys.reduce((at,key) => Math.min(at,key.time),Infinity));
// Keep off-grid edits visible even when the step is a whole degree.
function precision(value:number, minimum = 0) {
  return Math.max(minimum, value.toFixed(6).split('.')[1]?.replace(/0+$/, '').length ?? 0);
}
watch(() => [e.id,e.bone,e.key?.time,e.channel].join('/'), () => { inputMode.value=''; });
function rename(event:Event) {
  const input = event.target as HTMLInputElement;
  const next = input.value.trim();
  input.value = e.id;
  e.nameClip(next);
}
function component(part:'pre'|'post', axis:number, value:Component) {
  const key = e.key, previous = key?.[part];
  if (!key || !previous) return;
  const vector = [...previous];
  vector[axis] = value;
  e.edit({ type:'update',key,[part]:vector });
}
function expression(event:Event, part:'pre'|'post', axis:number) {
  const input = event.target as HTMLInputElement;
  const next = input.value.trim();
  input.value = String(e.key?.[part]?.[axis] ?? '');
  inputMode.value = '';
  if (next) component(part,axis,Number.isFinite(Number(next)) ? Number(next) : next);
}
// Draw the same sampled channels as the viewport, including true pre/post
// breaks. Never synthesize editable Bezier handles for an RP keyframe.
const curve = computed(() => {
  const tr = e.track;
  if (!tr?.editable || !tr.keys.length) return;
  const times = new Set(Array.from({length:129},(_,i) => i*e.range/128));
  for (const k of tr.keys) {
    times.add(k.time);
    if (k.pre && k.time > 0) times.add(Math.max(0,k.time-e.range*1e-8));
  }
  const warnings = new Set<string>();
  const points = [...times].sort((a,b)=>a-b).map(time => ({time, value:sampleTrack(tr,time,e.context,warnings)}));
  if (warnings.size) return;
  const low = points.reduce((v,p) => Math.min(v,...p.value),Infinity);
  const high = points.reduce((v,p) => Math.max(v,...p.value),-Infinity);
  const y = (value:number) => high === low ? 42 : 76 - (value-low)*68/(high-low);
  return {low,high,paths:axes.map((_,axis) => points.map(p => (p.time*240/e.range).toFixed(3)+','+y(p.value[axis]).toFixed(3)).join(' '))};
});
function setTime(value:number) {
  const start = earliest.value;
  if (e.edit({type:'move', keys:e.keys,delta:value-start})) e.seek(value);
  else rejectedTime.value++;
}
function addCustom() {
  const name = newBone.value.trim();
  if (!/^[a-zA-Z][\w.]*$/.test(name)) return;
  e.selectBone(name);
  e.add(name);
  newBone.value = '';
}
</script>

<template>
  <aside class="inspector semantic animation-inspector">
    <template v-if="e.clip">
      <header>
        <LInput class="clip-name" :model-value="e.id" :label="t('motion.name')" :title="t('motion.name')" :disabled="e.locked"
                @change="rename" @keydown.enter="($event.target as HTMLInputElement).blur()"/>
        <LTooltip :text="t('workbench.source')">
          <LButton class="source-switch" variant="subtle" icon="code" icon-only :label="t('workbench.source')" @click="$emit('source')"/>
        </LTooltip>
      </header>
      <PreviewReference class="motion-target" :importable="!e.locked" :label="t(e.suggestion.value?'mob.suggested':'motion.target')" :options="e.targets" :value="e.requested"
                        :external="e.actorLook?.localModel"
                        @bind="e.bind($event ?? 'player')" @locate="$emit('locate',$event)"/>
      <small v-if="e.suggestion.ambiguous">{{ t('mob.ambiguous') }}</small>
      <PreviewReference :importable="!e.locked" v-if="!e.target.actor && e.target.kind==='model' && !e.target.missingTexture && !e.target.nativeTexture"
                        :label="t('motion.texture')" :options="e.swatches" :value="e.target.texture" texture
                        @bind="e.bindTexture" @locate="$emit('locate',$event)"/>
      <LPropertyGroup v-if="e.keys.length" class="frame-fields" :disabled="e.locked"
                      :label="e.key ? e.key.bone+' / '+t(`assets.${e.key.channel}`) : t('motion.many',{count:e.keys.length})">
        <LPropertyRow :label="t('motion.time')">
          <LNumber :key="rejectedTime" class="key-time" :label="t('motion.time')" :model-value="earliest" :min="0" :max="Number.MAX_SAFE_INTEGER"
                      :step="1/e.fps" :precision="precision(earliest,2)" :disabled="!e.editableKeys" @update:model-value="setTime"/>
          <template #actions>
            <LTooltip :text="t('motion.delete')">
              <LButton variant="subtle" icon-only icon="trash" :label="t('motion.delete')" :disabled="!e.editableKeys" @click="e.action('delete')"/>
            </LTooltip>
          </template>
        </LPropertyRow>
        <LPropertyRow v-if="mode!=='unknown'" :label="t('motion.interpolation')">
          <LSelect class="interpolation" :label="t('motion.interpolation')" :options="interpolation" :model-value="mode"
                   :disabled="!e.editableKeys || !e.clip.catmullrom" @update:model-value="e.edit({type:'interpolate',keys:e.keys,interpolation:$event as 'linear'|'catmullrom'})"/>
        </LPropertyRow>
        <template v-if="e.key && e.track?.editable">
          <LPropertyRow :label="t('motion.split')">
            <LSwitch hide-label :label="t('motion.split')" :model-value="!!e.key.pre" :disabled="e.locked"
                     @update:model-value="e.edit({type:'update',key:e.key!,pre:$event ? e.key!.post : null})"/>
          </LPropertyRow>
          <template v-for="part in parts" :key="part">
            <small v-if="e.key.pre">{{ t(part==='pre'?'motion.incoming':'motion.outgoing') }}</small>
            <div v-for="(value,axis) in e.key[part]" :key="axis" class="axis-row" :data-component="part+axis" :data-axis="axis">
              <b>{{ axes[axis] }}</b>
              <LNumber v-if="typeof value==='number' && inputMode!==part+axis" :label="part+' '+axes[axis]" :model-value="value"
                       :precision="precision(value)"
                       :step="e.channel==='scale' ? .01 : e.channel==='rotation' ? 1 : .1" :min="-Number.MAX_SAFE_INTEGER" :max="Number.MAX_SAFE_INTEGER"
                       :disabled="e.locked" modifiers @update:model-value="component(part,axis,$event)"/>
              <LInput v-else :label="part+' '+axes[axis]" :model-value="String(value)" :disabled="e.locked"
                      @change="expression($event,part,axis)" @keydown.enter="($event.target as HTMLInputElement).blur()"/>
              <LTooltip :text="t('motion.axisExpr')">
                <LButton variant="subtle" class="fx" :aria-label="t('motion.axisExpr')" :disabled="e.locked"
                         :aria-pressed="typeof value==='string' || inputMode===part+axis"
                         @click="inputMode = inputMode===part+axis ? '' : part+axis">{{ t('motion.function') }}</LButton>
              </LTooltip>
            </div>
          </template>
        </template>
        <small v-else-if="e.key">{{ t('motion.readOnly') }}</small>
      </LPropertyGroup>
      <LPropertyGroup v-if="e.bone && e.keys.length<=1" :label="e.bone" class="bone-fields">
        <LPropertyRow v-if="parent" :label="t('motion.parent')"><span>{{ parent }}</span></LPropertyRow>
        <LPropertyRow :label="t('motion.track')">
          <LSelect :label="t('motion.track')" :model-value="e.channel" :options="channels.map(value => ({value,label:t(`assets.${value}`)}))"
                   @update:model-value="e.selectBone(e.bone,$event)"/>
          <template #actions>
            <LTooltip :text="t(e.track?'motion.add':'motion.addTrack')">
              <LButton variant="subtle" icon-only icon="plus" :label="t(e.track?'motion.add':'motion.addTrack')" :disabled="e.locked" @click="e.add()"/>
            </LTooltip>
            <LTooltip v-if="e.track" :text="t('motion.remove')">
              <LButton variant="subtle" icon-only icon="trash" :label="t('motion.remove')" :disabled="e.locked || !e.track.editable"
                       @click="e.edit({type:'removeTrack',bone:e.bone,channel:e.channel})"/>
            </LTooltip>
          </template>
        </LPropertyRow>
        <figure v-if="curve" class="curve">
          <svg viewBox="0 0 240 84" preserveAspectRatio="none" :aria-label="t('motion.curve')">
            <path d="M0 21H240M0 42H240M0 63H240M60 0V84M120 0V84M180 0V84" fill="none" stroke="var(--l-line)"/>
            <polyline v-for="(line,i) in curve.paths" :key="i" :data-axis="i" :points="line" stroke="var(--axis)" stroke-width="1.6" fill="none"/>
            <path ref="curveCursor" stroke="var(--l-accent)"/>
          </svg>
          <figcaption>{{ +curve.low.toFixed(3) }} … {{ +curve.high.toFixed(3) }}
            <span v-for="(axis,i) in axes" :key="i" :data-axis="i">{{ axis }}</span>
          </figcaption>
        </figure>
      </LPropertyGroup>
      <LPropertyGroup :label="t('motion.clip')" :disabled="e.locked">
        <LPropertyRow :label="t('motion.duration')">
          <LNumber class="duration" :model-value="e.clip.duration" :label="t('motion.duration')" :step=".05" :precision="precision(e.clip.duration,2)" :min="0" :max="Number.MAX_SAFE_INTEGER"
                   :disabled="e.locked" @update:model-value="e.field('animation_length',$event)"/>
        </LPropertyRow>
        <LPropertyRow :label="t('motion.end')">
          <LSelect class="loop-mode" :label="t('motion.end')" :model-value="String(e.clip.loop)" :options="loop" :disabled="e.locked"
                   @update:model-value="e.field('loop',$event==='hold_on_last_frame'?$event:$event==='true')"/>
        </LPropertyRow>
        <LPropertyRow :label="t('motion.rate')">
          <LNumber v-if="e.rate!==undefined" class="native-rate" :model-value="e.rate" :step=".1" :precision="precision(e.rate,1)" :min="0" :max="Number.MAX_SAFE_INTEGER"
                   :label="t('motion.rate')" :disabled="e.locked" @update:model-value="e.setRate"/>
          <LButton v-else variant="subtle" @click="$emit('source')">{{ t('motion.custom') }}</LButton>
        </LPropertyRow>
      </LPropertyGroup>
      <LPropertyGroup :label="t('motion.preview')">
        <LPropertyRow :label="t('motion.speed')">
          <LNumber class="preview-speed" :label="t('motion.speed')" v-model="e.speed" :precision="precision(e.speed,2)" :min=".05" :max="16" :step=".25"/>
        </LPropertyRow>
        <LPropertyRow :label="t('motion.fps')">
          <LSelect :model-value="String(e.fps)" :label="t('motion.fps')" :options="[12,20,24,25,30,48,60].map(v=>({value:String(v),label:v+' fps'}))"
                   @update:model-value="e.fps=Number($event)"/>
        </LPropertyRow>
      </LPropertyGroup>
      <LPropertyGroup :label="t('motion.addTrack')" :collapsed="e.bones.length>0" :disabled="e.locked">
        <LPropertyRow :label="t('motion.newBone')">
          <LInput v-model="newBone" :label="t('motion.newBone')" :disabled="e.locked" @keydown.enter="addCustom"/>
          <template #actions>
            <LButton icon-only icon="plus" :label="t('motion.addTrack')" :disabled="e.locked || !/^[a-zA-Z][\w.]*$/.test(newBone.trim())" @click="addCustom"/>
          </template>
        </LPropertyRow>
      </LPropertyGroup>
    </template>
    <p v-else>{{ t('assets.badClip') }}</p>
  </aside>
</template>

<style scoped>
header, .axis-row { display:flex; align-items:center; gap:6px; }
header { padding:4px 4px 8px; }
.clip-name { flex:1; min-width:0; }
.clip-name :deep(input) { font-weight:550; }
.animation-inspector :deep(.l-property-content:not([hidden])) { grid-template-columns:minmax(0,1fr); }
[data-axis="0"] { --axis:var(--l-accent-rose); }
[data-axis="1"] { --axis:var(--l-accent-teal); }
[data-axis="2"] { --axis:var(--l-accent-steel); }
.axis-row b, figcaption span { color:var(--axis); font:600 12px var(--l-mono); }
.axis-row b { width:16px; text-align:center; }
.axis-row > :nth-child(2) { flex:1; min-width:0; max-width:none; }
.fx { font:italic 13px Georgia,serif; padding:0; width:26px; }
.fx[aria-pressed=true] { color:var(--l-accent); }
.curve { margin:1px 0 0; }
.curve svg { display:block; background:var(--canvas); width:100%; height:80px; border:1px solid var(--l-line); border-radius:4px; }
figcaption { color:var(--l-text-2); font-size:11px; margin-top:4px; }
figcaption span { margin-left:7px; }
.animation-inspector small { font-family:inherit; font-size:12px; line-height:1.45; color:var(--l-text-2); margin:0; }
@container l-inspector (width < 250px) {
  .animation-inspector :deep(.l-property-row) {--l-property-label-width:34%;}
  .animation-inspector :deep(.l-property-row:has(.l-property-actions,.l-resource-picker)) {
    grid-template-columns:0 minmax(0,1fr) auto;
    grid-template-rows:auto auto;
    row-gap:3px;
  }
  .animation-inspector :deep(.l-property-row:has(.l-property-actions,.l-resource-picker) > .l-property-label) {
    grid-area:1/1/2/-1;margin:0;translate:none;
  }
  .animation-inspector :deep(.l-property-row .l-number button) {display:none;}
  .animation-inspector :deep(.l-select select) {padding-inline:5px 20px;font-size:12px;}
  .animation-inspector :deep(.l-select .l-icon) {right:3px;}
}
</style>
