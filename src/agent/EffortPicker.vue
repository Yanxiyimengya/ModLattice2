<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../../electron/i18n';
import type { Effort } from '../../electron/agent/providers/effort';
import { label } from './labels';

const { levels } = defineProps<{ levels: readonly Effort[] }>();
const selected = defineModel<Effort>();
const title = computed(() => t(levels.includes('thinking') ? 'agent.thinkingMode' : 'agent.effort'));
const height: Record<Effort, number> = { none: 0, thinking: 2, minimal: 1, low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
const maximum = computed(() => selected.value !== undefined && selected.value === levels.at(-1) && height[selected.value] >= 3);
const options = computed(() => [undefined, ...levels]);
function move(event: KeyboardEvent) {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  if (!keys.includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  const list = options.value;
  const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1
    : (list.indexOf(selected.value) + list.length + step) % list.length;
  selected.value = list[next];
  (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role=radio]')[next]?.focus();
}
</script>

<template>
  <div class="effort-picker" role="radiogroup" :aria-label="title" @keydown="move">
    <div class="effort-head">
      <span>{{ title }}</span>
      <button type="button" role="radio" data-reset-effort :title="t('agent.resetEffort')"
              :tabindex="selected ? -1 : 0" :aria-checked="!selected" @click="selected = undefined">
        {{ t('agent.effort.default') }}
      </button>
    </div>
    <div class="effort-levels" :data-count="levels.length">
      <button v-for="(level, index) in levels" :key="level" :data-effort="level" type="button" role="radio"
              :style="{ '--order': index }"
              :class="{ peak: maximum && level === selected, charged: selected === level && height[level] >= 3 }"
              :title="level === levels.at(-1) && height[level] >= 3 ? t('agent.maxEffort') : label('effort.' + level)"
              :aria-checked="selected === level" :tabindex="selected === level ? 0 : -1" @click="selected = level">
        <svg viewBox="0 0 40 40" aria-hidden="true">
          <path v-if="level === 'none'" d="m20 21 14 7-14 7-14-7z" fill="none" stroke="currentColor"
                stroke-linejoin="round" stroke-dasharray="3 3" stroke-width="1.6" />
          <g v-else-if="level === 'thinking'" class="power">
            <path d="m20 21 14 7-14 7-14-7z" fill="var(--left-face)" />
            <path d="m20 9 14 7-14 7-14-7z" fill="var(--top-face)" />
            <path d="M6 16v12l14 7V23z" fill="var(--left-face)" />
            <path d="M34 16v12l-14 7V23z" fill="var(--right-face)" />
            <path class="signal" d="m8 11 12-6 12 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </g>
          <g v-else :transform="level === 'minimal' ? 'translate(5 8) scale(.75)' : undefined">
            <g v-for="i in height[level]" :key="i" :style="{ '--layer': i - 1 }" :transform="'translate(0 ' + (1-i)*4.6 + ')'">
              <g class="slab">
                <path d="M6 27.5v3.1l14 7v-3.1z" fill="var(--left-face)" />
                <path d="M34 27.5v3.1l-14 7v-3.1z" fill="var(--right-face)" />
                <path class="facet" d="m20 20.5 14 7-14 7-14-7z" fill="var(--top-face)" />
              </g>
            </g>
          </g>
          <path v-if="selected === level && height[level] >= 3" class="spark"
                d="M34 1q0 5.5 5.5 5.5Q34 6.5 34 12q0-5.5-5.5-5.5Q34 6.5 34 1Z" />
        </svg>
        <span :class="{ intense: selected === level && height[level] >= 3 }">{{ label('effort.' + level) }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.effort-picker {
  border-top: 1px solid var(--l-line);
  margin: 3px 5px 5px;
  color: var(--muted);
  font-size: 12px;
}
.effort-head { display: flex; align-items: center; justify-content: space-between; margin: 7px 0 8px 3px; }
.ml-agent .effort-head button {
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 11px;
  line-height: 17px;
  color: var(--muted);
}
.ml-agent .effort-head button[aria-checked=true] { color: var(--l-accent); background: var(--tint); }
.effort-head button[aria-checked=true]::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}
.effort-levels { display: flex; flex-wrap: wrap; gap: 5px; }
.ml-agent .effort-levels button {
  --top-face: color-mix(in srgb, var(--muted) 70%, var(--l-surface));
  --left-face: color-mix(in srgb, var(--muted) 56%, var(--l-surface));
  --right-face: color-mix(in srgb, var(--muted) 34%, var(--l-surface));
  position: relative;
  flex: 1 1 0;
  gap: 3px;
  padding: 6px 1px 7px;
  flex-direction: column;
  color: var(--muted);
  background: color-mix(in srgb, var(--l-text) 3%, transparent);
  border: 1px solid var(--l-line);
  border-radius: 9px;
}
.ml-agent .effort-levels[data-count="6"] button { flex-basis: 30%; }
.ml-agent .effort-levels[data-count="7"] button { flex-basis: 22%; }
.ml-agent .effort-levels button svg { width: 32px; height: 32px; }
.effort-levels button span { line-height: 17px; font-size: 11.5px; }
.effort-levels[data-count="5"] { gap: 4px; }
.effort-levels[data-count="5"] button span { font-size: 11px; }
.ml-agent .effort-levels button:hover { border-color: var(--l-line-strong); }
.ml-agent .effort-levels button[aria-checked=true] {
  --top-face: #85eec7;
  --left-face: #2cad88;
  --right-face: #0b836d;
  color: var(--l-accent);
  font-weight: 600;
  border-color: var(--l-accent);
  background: var(--tint);
}
.ml-agent .effort-levels button.peak {
  background: linear-gradient(145deg, color-mix(in srgb, var(--l-accent) 20%, var(--l-surface)), var(--tint));
  box-shadow: inset 0 1px 0 #ffffff20, 0 2px 10px #30c99918;
}
.peak svg { filter: drop-shadow(0 2px 4px #32da9326); }
.spark { fill: var(--l-accent); transform-origin: 34px 6.5px; }
@media (prefers-reduced-motion: no-preference) {
  .effort-levels button {
    animation: ml-level-in .2s ease-out calc(var(--order) * 25ms) backwards;
    transition: border-color .15s, background-color .15s, transform .16s;
  }
  .effort-levels button:active { transform: scale(.95); }
  .slab { transition: transform .22s ease-out; }
  [aria-checked=true] .power { animation: ml-start .34s ease-out; transform-origin: 20px 35px; }
  [aria-checked=true] .signal { animation: ml-beacon 2.6s ease-in-out infinite; }
  @keyframes ml-start { from { transform: scaleY(.42); } 70% { transform: scaleY(1.07); } }
  @keyframes ml-beacon { 0%, 65%, 100% { opacity: .45; } 30% { opacity: 1; transform: translateY(-2px); } }
  .effort-levels button[aria-checked=false]:is(:hover,:focus-visible) .slab {
    transform: translateY(calc(-1.5px - var(--layer) * .55px));
  }
  .effort-levels button[aria-checked=true] .slab {
    animation: ml-stack .32s cubic-bezier(.22,.85,.28,1.32) calc(var(--layer) * 46ms) backwards;
  }
  .charged .facet { animation: ml-illuminate 4.6s ease-in-out calc(.6s + var(--layer) * .1s) infinite; }
  .peak .facet { animation-duration: 3.4s; }
  .peak::after {
    content: '';
    pointer-events: none;
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: linear-gradient(115deg, transparent 35%, #b7ffdf2b 47%, transparent 59%) 150% 0 / 310% 100% no-repeat;
    animation: ml-sheen 5.8s ease-in-out .3s infinite;
  }
  .spark { animation: ml-spark 2.8s ease-in-out infinite alternate; }
  @keyframes ml-level-in { from { opacity: 0; translate: 0 5px; } }
  @keyframes ml-stack { from { opacity: .25; transform: translateY(5px); } }
  @keyframes ml-illuminate { 0%, 24%, 100% { fill: var(--top-face); } 11% { fill: #d9ffee; } }
  @keyframes ml-sheen { 0% { background-position: 135% 0; } 26%, 100% { background-position: -35% 0; } }
  @keyframes ml-spark { from { transform: scale(.75); opacity: .7; } to { transform: scale(1.1); opacity: 1; } }
}
@media (forced-colors: active) {
  .ml-agent .effort-picker button[aria-checked=true] { border: 2px solid Highlight; }
}
</style>
