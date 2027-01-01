<script setup lang="ts">
import {finite} from '../../../../electron/serialization/values';
import {InspectorIssue} from '../../inspectorFeedback';
import { computed, ref, watch } from 'vue';
import { LButton, LNumber, LPropertyRow, LSlider, LSwitch, LTooltip } from 'lattice-ui';
import { object } from '../../../../electron/platforms/bedrock/bedrock';
import { usePreviews } from '../../previews';
import { label, scalar, vector, expressionValue, type Data, type Scalar } from './fields';
import { cell, nativeSheet, readSheet, sheetIssue, type Sheet } from './sheet';
import { useInspector } from './context';
import MolangField from './MolangField.vue';

const props=defineProps<{value:Data;disabled?:boolean}>();
const emit=defineEmits<{change:[value:Data];source:[]}>();
const {session,texture,advanced}=useInspector();
const cache=usePreviews();
const native=computed(()=>advanced.has('texture'));
const opened=ref(false);
const url=ref('');
const pixels=ref<number[]>();
const frame=ref(1);
const book=computed(()=>object(props.value.flipbook) ? props.value.flipbook : undefined);
const draft=ref<Sheet>();
const decoded=computed(()=>readSheet(props.value));
const sheet=computed(()=>draft.value ?? decoded.value);
const issue=computed(()=>sheet.value && sheetIssue(sheet.value));
const total=computed(()=>sheet.value ? sheet.value.columns*sheet.value.rows : 1);
const size=computed(()=>[finite(props.value.texture_width) ?? 1,finite(props.value.texture_height) ?? 1]);
const stamp=computed(()=>texture.value && cache.stamp(texture.value));
watch([texture,stamp,opened],async ([path,,show],_,cleanup)=>{
  let stale=false;
  cleanup(()=>{stale=true;});
  url.value='';
  pixels.value=undefined;
  if (!path || !show) return;
  try {
    const disk=await window.desktop.readDocument(session,path);
    if (stale) return;
    if (disk.dimensions) pixels.value=[disk.dimensions.width,disk.dimensions.height];
    const image=await cache.preview(path,disk,512);
    if (!stale) url.value=image.url;
  } catch { /* An external texture can still be edited in declared UV units. */ }
},{immediate:true});
watch(()=>JSON.stringify(props.value),()=>{ draft.value=undefined;frame.value=decoded.value?.first ?? 1; },{immediate:true});
function toggle() {
  draft.value=undefined;
  if (native.value) advanced.delete('texture');
  else advanced.add('texture');
}
function edit(values:Partial<Sheet>) {
  const old=sheet.value;
  if (!old || props.disabled) return;
  const next={...old,...values};
  if (!next.animated) next.last=next.first;
  const result=nativeSheet(props.value,next);
  draft.value=result ? undefined : next;
  if (result) emit('change',result);
}
function add() {
  const s=sheet.value;
  if (!s || issue.value) return;
  const [x,y]=cell(s,s.first);
  const delta=s.columns>1 ? s.columns-1-x : s.rows-1-y;
  edit({animated:true,last:s.first+delta});
}
function patch(key:string,value:unknown,nested=false) {
  if (!props.disabled) emit('change',nested ? {...props.value,flipbook:{...book.value,[key]:value}} : {...props.value,[key]:value});
}
const nativeRows=computed(()=>{
  const uv=props.value, f=book.value;
  const row=(key:'uv'|'uv_size'|'base_UV'|'size_UV'|'step_UV'|'max_frame',fallback:Scalar|Scalar[],nested=false,numbersOnly=false) => {
    const source=nested ? f : uv, raw=source?.[key] ?? fallback;
    const value=numbersOnly ? raw : expressionValue(raw);
    const ok=Array.isArray(fallback) ? vector(value,2) && (!numbersOnly || value.every(Number.isFinite)) : scalar(value);
    return {key,value:scalar(value)||vector(value,2)?value:fallback,nested,numbersOnly,ok};
  };
  return [
    ...(!f || uv.uv!==undefined ? [row('uv',[0,0])] : []),
    ...(!f || uv.uv_size!==undefined ? [row('uv_size',[1,1])] : []),
    ...(f ? [row('base_UV',[0,0],true),row('size_UV',[1,1],true,true),row('step_UV',[0,0],true,true),
      row('max_frame',1,true)] : []),
  ];
});
const keys=['texture_width','texture_height'] as const;
const selectors=['columns','rows','first','last'] as const;
const fields=computed(()=>selectors.slice(0,sheet.value?.animated ? 4 : 3));
const coordinate=computed(()=>sheet.value ? cell(sheet.value,Math.min(total.value,frame.value)) : [0,0]);
const stride=computed(()=>{
  const step=book.value?.step_UV;
  if (!Array.isArray(step) || book.value?.max_frame===1) return '';
  return step[0] ? step[0]>0 ? '→' : '←' : step[1]>0 ? '↓' : '↑';
});
const tile=computed(()=>{
  const s=sheet.value!;
  const [x,y]=coordinate.value;
  const ratio=pixels.value ? (pixels.value[0]/s.columns)/(pixels.value[1]/s.rows) : 1;
  return {width:'min(100%, '+(112*ratio)+'px)',backgroundImage:'url('+url.value+')',backgroundSize:(s.columns*100)+'% '+(s.rows*100)+'%',
    backgroundPosition:(100*x/(s.columns-1||1))+'% '+(100*y/(s.rows-1||1))+'%',
    aspectRatio:String(ratio)};
});
function pick(e:MouseEvent) {
  const s=sheet.value!;
  const r=(e.currentTarget as HTMLElement).getBoundingClientRect();
  const x=Math.min(s.columns-1,Math.floor((e.clientX-r.left)/r.width*s.columns));
  const y=Math.min(s.rows-1,Math.floor((e.clientY-r.top)/r.height*s.rows));
  frame.value=Math.max(1,y*s.columns+x+1);
}
</script>
<template>
  <div class="texture-sheet" :data-native="native">
    <header>
      <span>{{ label(native?'nativeUV':'sheet') }}</span>
      <small v-if="size.every(Number.isFinite)" :title="label('nativeSize')">{{ label('uvUnits') }} {{ size.join(' × ') }}</small>
      <LTooltip :text="label(native?'normalMode':'nativeUV')">
        <LButton variant="subtle" icon="code" class="uv-toggle" icon-only :aria-pressed="native"
                 :label="label('startUV')" @click="toggle"/>
      </LTooltip>
    </header>
    <template v-if="native">
      <LPropertyRow v-for="k in keys" :key="k" :label="label(k)">
        <LNumber v-if="value[k]===undefined || Number.isInteger(value[k])" :model-value="finite(value[k]) ?? 1" :min="1" :step="1"
                 :max="65536" :label="label(k)" :disabled="disabled" @update:model-value="patch(k,Math.round($event))"/>
        <LButton v-else variant="subtle" @click="emit('source')">{{ label('unsupported') }}</LButton>
      </LPropertyRow>
      <LPropertyRow v-for="row in nativeRows" :key="row.key" :label="label(row.key)" :data-uv="row.key">
        <MolangField v-if="row.ok" native :value="row.value" :spec="{numbersOnly:row.numbersOnly,scope:'update'}"
                     :title="label(row.key)" :disabled="disabled" @change="patch(row.key,$event,row.nested)"/>
        <LButton v-else variant="subtle" @click="emit('source')">{{ label('unsupported') }}</LButton>
      </LPropertyRow>
      <LButton v-if="value.flipbook===undefined && !sheet" variant="subtle" @click="emit('source')">{{ label('unsupported') }}</LButton>
    </template>
    <template v-else-if="sheet">
      <div class="config">
        <label v-for="k in fields" :key="k">
          <span>{{ label(k==='first'?'firstFrame':k==='last'?'endFrame':k) }}</span>
          <LNumber :model-value="sheet[k]" :data-slice="k" :min="1" :step="1" :max="k==='first'||k==='last'?total:4096"
                   :label="label(k==='first'?'firstFrame':k==='last'?'endFrame':k)" :disabled="disabled"
                   @update:model-value="edit({[k]:Math.round($event)})"/>
        </label>
        <LButton v-if="!sheet.animated" class="add-book" variant="subtle" icon="plus" :disabled="disabled || !!issue" @click="add">{{ label('sequence') }}</LButton>
      </div>
      <InspectorIssue v-if="issue" :message="label(issue)"/>
      <details :open="opened" @toggle="opened=($event.target as HTMLDetailsElement).open">
        <summary>{{ label('grid') }}<span v-if="book && !issue" class="stride">{{ stride }} {{ label('frames') }} {{ book.max_frame }}</span></summary>
        <div v-if="url" class="preview-grid">
          <div class="atlas" @click="pick" :style="{width:'min(100%, '+(132*(pixels?.[0] ?? size[0])/(pixels?.[1] ?? size[1]))+'px)'}">
            <img :src="url" :alt="label('grid')"/>
            <div class="lines" :style="{backgroundSize:(100/sheet.columns)+'% '+(100/sheet.rows)+'%'}"/>
            <i :style="{width:100/sheet.columns+'%',height:100/sheet.rows+'%',left:100*coordinate[0]/sheet.columns+'%',top:100*coordinate[1]/sheet.rows+'%'}"/>
          </div>
          <div class="tile" :style="tile"/>
        </div>
        <small v-else>{{ label('noSheet') }}</small>
        <small v-if="pixels">{{ pixels.join('×') }} / {{ pixels.map((n,i)=>Number((n/(i?sheet!.rows:sheet!.columns)).toFixed(3))).join('×') }}</small>
        <small v-if="total>1" class="frame-index">{{ label('cellFrame') }} {{ frame }} / {{ total }}</small>
        <LSlider v-if="total>1" v-model="frame" :min="1" :max="total" :step="1" :label="label('cellFrame')"/>
      </details>
    </template>
    <small v-else class="problem">{{ label('atlasUV') }}</small>
    <template v-if="book && (native || sheet) && !issue">
      <LPropertyRow v-for="key in (['stretch_to_lifetime','loop'] as const)" :key="key" :label="label(key)">
        <LSwitch hide-label :label="label(key)" :data-book="key" :disabled="disabled" :model-value="!!book[key]" @update:model-value="patch(key,$event,true)"/>
      </LPropertyRow>
      <LPropertyRow v-if="!book.stretch_to_lifetime" :label="label('frames_per_second')">
        <LNumber v-if="book.frames_per_second===undefined || Number.isFinite(book.frames_per_second)" :model-value="finite(book.frames_per_second) ?? 0"
                 data-book="fps" :min="0" :max="Number.MAX_SAFE_INTEGER" :step="1" :label="label('frames_per_second')" :disabled="disabled"
                 @update:model-value="patch('frames_per_second',$event,true)"/>
        <LButton v-else variant="subtle" @click="emit('source')">{{ label('unsupported') }}</LButton>
      </LPropertyRow>
    </template>
  </div>
</template>
<style scoped>
.texture-sheet { display:grid; grid-template-columns:minmax(0,1fr); gap:6px; border-top:1px solid var(--l-line); padding-top:5px; }
header { display:flex; align-items:center; gap:6px; color:var(--l-text); }
header span { margin-inline-end:auto; }
small,.config span,summary { color:var(--l-text-2); font-size:11.5px; }
.config { display:grid; grid-template-columns:minmax(0,1fr); gap:5px; align-items:center; }
.config label:not(.l-switch, .l-check) { min-width:0; display:grid; gap:6px; grid-template-columns:var(--l-property-label-width, 84px) minmax(0,1fr); align-items:center; }
.add-book { justify-self:stretch; padding-inline:2px; min-width:0; }
@container l-inspector (max-width:235px) {
  .add-book { grid-column:1/-1; }
  header { flex-wrap:wrap; gap:3px; }
  .config { column-gap:5px; }
}
.uv-toggle[aria-pressed=true] { color:var(--l-accent); background:var(--l-accent-soft); }
summary { cursor:pointer; padding-block:4px; }
summary:hover { color:var(--l-accent); }
.problem { color:var(--l-accent-amber); white-space:normal; line-height:1.45; }
.stride { float:inline-end; font-family:var(--l-mono); }
.frame-index { display:block; margin-top:5px; }
.preview-grid { display:grid; grid-template-columns:minmax(0,1fr) 25%; gap:8px; align-items:center; justify-items:center; margin:5px 0; }
.atlas,.tile { background-color:#414955; image-rendering:pixelated; }
.atlas { position:relative; cursor:crosshair; }
img { width:100%; height:auto; display:block; }
.tile { width:100%; max-height:112px; background-repeat:no-repeat; }
.lines,.atlas i { position:absolute; inset:0; pointer-events:none; }
.lines { background-image:linear-gradient(#9ab4cc99 1px,transparent 1px),linear-gradient(90deg,#9ab4cc99 1px,transparent 1px); }
.atlas i { outline:2px solid var(--l-accent); outline-offset:-1px; }
</style>
