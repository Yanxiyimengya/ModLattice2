<script setup lang="ts">
import { computed, ref } from 'vue';
import { LButton, LColorPicker, LNumber, LTooltip } from 'lattice-ui';
import { t } from '../../../../electron/i18n';
import { object } from '../../../../electron/platforms/bedrock/bedrock';
import { age, label } from './fields';
import { blend, nativeColor, rgba, stops, type Color, type Gradient, type Stop } from './colors';

const props = defineProps<{ value: unknown; disabled?: boolean }>();
const emit = defineEmits<{ change: [value: Color | Record<string,unknown>]; source: [] }>();
const solid = computed(() => rgba(props.value));
const isGradient = (value:unknown): value is Gradient =>
  (object(value) || Array.isArray(value)) && Object.values(value).every(color=>!!rgba(color));
const gradient = computed<Gradient | undefined>(() =>
  object(props.value) && isGradient(props.value.gradient) ? props.value.gradient : undefined);
const points = computed(() => stops(gradient.value));
const current = ref('');
const selected = computed(() => points.value.find(p => p.id === current.value) ?? points.value[0]);
const keyed = computed(() => !Array.isArray(gradient.value));
const dragging = ref<number>();
const track = ref<HTMLElement>();
const position = (p: Stop) => dragging.value !== undefined && p.id === selected.value.id ? dragging.value : p.position;
const paint = computed(() => 'linear-gradient(90deg,' + points.value.slice().sort((a,b) => position(a)-position(b))
  .map(p => p.hex + ' ' + position(p)*100 + '%').join(',') + ')');
function set(next: Gradient) {
  if (object(props.value) && !props.disabled) emit('change',{ ...props.value,gradient: next });
}
function color(hex: string) {
  if (solid.value) return emit('change',nativeColor(hex,props.value as Color));
  const p = selected.value;
  const g = gradient.value;
  if (!g || !p) return;
  const next = nativeColor(hex,p.color);
  if (Array.isArray(g)) set(g.map((value,i) => i === Number(p.id) ? next : value));
  else set({ ...g,[p.id]:next });
}
function convert() {
  if (!solid.value) return;
  emit('change',{ gradient: { '0.0': props.value, '1.0': nativeColor(solid.value.slice(0,7)+'00',props.value as Color) }, interpolant: age });
}
const rounded = (v: number) => Number(Math.min(1,Math.max(0,v)).toFixed(3));
function at(e: MouseEvent) {
  const box = track.value!.getBoundingClientRect();
  return rounded((e.clientX - box.left)/box.width);
}
function add(value?: number) {
  const g = gradient.value;
  const list = points.value;
  if (!g || !list.length || list.length >= 64) return;
  const gaps = list.slice(1).map((p,i) => ({ left: list[i], right: p, size: p.position-list[i].position }));
  const gap = gaps.sort((a,b) => b.size-a.size)[0];
  const pos = value ?? rounded((gap.left.position+gap.right.position)/2);
  if (list.some(p => p.position === pos)) return;
  const left = list.slice().reverse().find(p => p.position <= pos) ?? list[0];
  const right = list.find(p => p.position >= pos) ?? list.at(-1)!;
  const next = blend(left,right,pos);
  if (Array.isArray(g)) {
    const copy = g.slice();
    const index = list.filter(p => p.position < pos).length;
    copy.splice(index,0,next);
    current.value = String(index);
    set(copy);
  } else {
    current.value = String(pos);
    set({ ...g,[current.value]:next });
  }
}
function remove() {
  const g = gradient.value;
  if (!g || points.value.length <= 2) return;
  const id = selected.value.id;
  if (Array.isArray(g)) set(g.filter((_,i) => i !== Number(id)));
  else {
    const copy = { ...g };
    delete copy[id];
    set(copy);
  }
  current.value = '';
}
function shift(pos: number) {
  const g = gradient.value;
  if (!g || Array.isArray(g) || points.value.some(p => p.position === pos)) return;
  const copy = { ...g }, p = selected.value;
  delete copy[p.id];
  current.value = String(pos);
  copy[current.value] = p.color;
  set(copy);
}
function start(e: PointerEvent, point: Stop) {
  if (e.button !== 0 || props.disabled) return;
  current.value = point.id;
  if (keyed.value) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) dragging.value = at(e);
}
function finish() {
  const value = dragging.value;
  dragging.value = undefined;
  if (value !== undefined) shift(value);
}
</script>

<template>
  <div class="particle-tint">
    <div v-if="solid" class="swatches">
      <LColorPicker :model-value="solid" :label="label('color')" alpha :disabled="disabled" @update:model-value="color"/>
      <LButton variant="subtle" :disabled="disabled" icon="plus" @click="convert">{{ label('gradient') }}</LButton>
    </div>
    <template v-else-if="selected">
      <div ref="track" class="track l-checker" :title="label('addStop')" @click.self="add(at($event))">
        <div class="gradient" :style="{ background:paint }"/>
        <button v-for="point in points" :key="point.id" class="handle l-focus" :style="{ left: position(point)*100+'%', backgroundColor: point.hex }"
                :aria-label="label('stop') + ' ' + point.position" :aria-pressed="selected.id === point.id" :disabled="disabled"
                @click.stop="current = point.id" @pointerdown="start($event,point)" @pointermove="move" @pointerup="finish"
                @lostpointercapture="dragging = undefined" @pointercancel="dragging = undefined"/>
      </div>
      <div class="swatches">
        <LColorPicker :model-value="selected.hex" :label="label('stop')" alpha :disabled="disabled" @update:model-value="color"/>
        <LNumber :label="label('at')" :model-value="dragging ?? selected.position" :min="0" :max="1" :step=".01" :precision="3"
                 :disabled="disabled || !keyed" @update:model-value="shift"/>
        <LTooltip :text="label('addStop')">
          <LButton variant="subtle" icon-only icon="plus" :disabled="disabled || points.length >= 64" :label="label('addStop')" @click="add()"/>
        </LTooltip>
        <LTooltip :text="label('removeStop')">
          <LButton variant="subtle" icon-only icon="minus" :disabled="disabled || points.length <= 2" :label="label('removeStop')" @click="remove"/>
        </LTooltip>
      </div>
    </template>
    <LButton v-else variant="subtle" icon="code" @click="emit('source')">{{ t('components.inSource') }}</LButton>
  </div>
</template>

<style scoped>
.particle-tint { display: grid; gap: 15px; min-width: 0; padding: 3px 0 1px; }
.track { position: relative; margin-inline: 8px; height: 18px; border-radius: 3px; cursor: copy; }
.gradient { position: absolute; inset: 0; border-radius: inherit; pointer-events: none; }
.handle { position: absolute; bottom: -7px; width: 14px; height: 14px; padding: 0; transform: translateX(-50%); border-radius: 50%;
  border: 2px solid var(--l-text); box-shadow: 0 1px 3px #0009; touch-action: none; cursor: pointer; }
.handle[aria-pressed=true] { outline: 2px solid var(--l-accent); outline-offset: 1px; z-index: 1; }
.swatches { display:flex; gap: 4px; align-items: center; flex-wrap: wrap; }
.swatches :deep(.l-number) { flex: 1 0 92px; }
.swatches :deep(.l-color-trigger) { width: 46px; }
</style>
