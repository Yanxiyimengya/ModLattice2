<script setup lang="ts">
import { t } from '../../electron/i18n';
import { computed } from 'vue';
import { directions, type Axis, type View } from './previewCamera';

const props = defineProps<{ view: View }>();
const emit = defineEmits<{ align: [axis: Axis] }>();
const axes = computed(() => {
  const { yaw, pitch } = props.view;
  const c = Math.cos(yaw), s = Math.sin(yaw), u = Math.cos(pitch), v = Math.sin(pitch);
  // World unit vectors in the camera's right, screen-down and depth directions.
  const basis = { X: [c, s * v, s * u], Y: [0, -u, v], Z: [-s, c * v, c * u] };
  return (Object.keys(directions) as Axis[]).map(id => {
    const axis = id.at(-1) as keyof typeof basis;
    const sign = id === axis ? 1 : -1;
    const [x, y, z] = basis[axis];
    const depth = sign * z;
    const aligned = depth > .99999 && props.view.ortho === 1;
    const opposite: Axis = sign === 1 ? `-${axis}` : axis;
    return {
      id, axis, aligned, target: aligned ? opposite : id, depth, negative: sign < 0,
      x: 50 + sign * x * 36, y: 50 + sign * y * 36,
    };
  });
});
</script>

<template>
  <div class="gizmo" role="group" :aria-label="t('preview.controls')" :aria-description="t('preview.rotate')">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <line v-for="a in axes" :key="a.id" :class="a.axis" x1="50" y1="50" :x2="a.x" :y2="a.y"
            :opacity="a.negative ? .48 : .98" :stroke-width="a.negative ? 1.1 : 2"/>
      <circle cx="50" cy="50" r="3.3"/>
    </svg>
    <button v-for="a in axes" :key="a.id" type="button" :data-axis="a.id"
            :class="[a.axis, { negative: a.negative }]" :aria-pressed="a.aligned"
            :aria-label="t('preview.axis', { axis: a.target })"
            :style="{ left: a.x + '%', top: a.y + '%', zIndex: 100 + Math.round(a.depth * 100) }"
            @click="emit('align', a.target)">
      <span>{{ a.negative ? '−' : '' }}{{ a.axis }}</span>
    </button>
  </div>
</template>

<style scoped>
.gizmo {
  position: absolute;
  width: 84px;
  aspect-ratio: 1;
  border-radius: 50%;
  background: color-mix(in srgb, var(--strip) 36%, transparent);
  box-shadow: inset 0 0 0 1px var(--l-line);
  touch-action: none;
  cursor: grab;
  container-type: inline-size;
  transition: background-color var(--l-motion), box-shadow var(--l-motion);
}
.gizmo:hover, .gizmo:focus-within {
  background: color-mix(in srgb, var(--strip) 82%, transparent);
  box-shadow: inset 0 0 0 1px var(--l-line-strong);
}
.gizmo:active, .gizmo:active button { cursor: grabbing; }
.X { --axis: #ff727b; }
.Y { --axis: #83da75; }
.Z { --axis: #69adff; }
svg { display: block; width: 100%; height: 100%; pointer-events: none; }
line { stroke: var(--axis); }
circle { fill: var(--l-text); }
button {
  display: grid;
  place-items: center;
  position: absolute;
  translate: -50% -50%;
  width: 26%;
  aspect-ratio: 1;
  border-radius: 50%;
  font: 650 clamp(9px, 10cqw, 12px)/1 var(--l-font);
}
span {
  display: grid;
  place-items: center;
  width: 72%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--axis);
  color: #11171d;
  box-shadow: 0 1px 3px #0003;
  transition: scale var(--l-fast) var(--l-ease), filter var(--l-fast);
}
.negative span {
  min-width: 13px;
  white-space: nowrap;
  color: color-mix(in srgb, var(--axis) 74%, var(--l-text));
  background: color-mix(in srgb, var(--axis) 13%, var(--strip));
  border: 1px solid color-mix(in srgb, var(--axis) 77%, var(--strip));
  font-size: .84em;
  letter-spacing: -.06em;
}
button:is(:hover, :focus-visible) span { scale: 1.15; filter: brightness(1.12); }
button[aria-pressed=true] span { box-shadow: 0 0 0 1.5px var(--strip), 0 0 0 2.5px var(--axis); }
</style>
