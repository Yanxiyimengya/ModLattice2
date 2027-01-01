<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';

const props = defineProps<{ label: string; disabled: boolean; active: boolean; context: string }>();
defineOptions({ inheritAttrs: false });
const id = useId();
const anchor = ref<HTMLButtonElement>(), popup = ref<HTMLDivElement>();
const open = ref(false);
// Use the native top layer so a narrow dock or a scrolled transcript cannot
// clip a menu. Keep its bottom edge attached as the dock is resized.
function place() {
  const el = popup.value, button = anchor.value;
  if (!el || !button || !open.value) return;
  const rect = button.getBoundingClientRect();
  const dock = button.closest('.box, .permission-line')!.getBoundingClientRect();
  const width = Math.min(innerWidth - 16, Math.max(266, Math.min(318, dock.width)));
  const left = Math.max(8, Math.min(innerWidth - width - 8, rect.x + rect.width / 2 - width / 2,
    dock.right - width));
  const above = rect.top >= 245 || rect.top >= innerHeight - rect.bottom;
  Object.assign(el.style, {
    width: width + 'px',
    left: Math.max(left, Math.min(dock.left, innerWidth - width - 8)) + 'px',
    top: above ? 'auto' : rect.bottom + 7 + 'px',
    bottom: above ? innerHeight - rect.top + 7 + 'px' : 'auto',
    maxHeight: Math.max(64, (above ? rect.top : innerHeight - rect.bottom) - 16) + 'px',
  });
}
const observer = new ResizeObserver(place);
function close() {
  if (open.value) popup.value?.hidePopover();
}
function toggle(event: Event) {
  open.value = (event as ToggleEvent).newState === 'open';
  if (!open.value) {
    observer.disconnect();
    window.removeEventListener('resize', place);
    return;
  }
  place();
  observer.observe(anchor.value!.closest('.composer')!);
  window.addEventListener('resize', place);
  void nextTick(() => {
    if (!open.value || !popup.value) return;
    const el = popup.value;
    const target = el.querySelector<HTMLElement>('input[type=search], [aria-checked=true]') ??
      el.querySelector<HTMLElement>('button');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  });
}
function keys(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    anchor.value?.focus();
    return;
  }
  if (event.defaultPrevented || !['ArrowDown','ArrowUp'].includes(event.key)) return;
  const items = [...popup.value!.querySelectorAll<HTMLElement>('button:not(:disabled),input')];
  event.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLElement);
  items[(i + items.length + (event.key === 'ArrowDown' ? 1 : -1)) % items.length]?.focus();
}
watch(() => [props.active, props.disabled, props.context], close);
onBeforeUnmount(() => {
  observer.disconnect();
  window.removeEventListener('resize', place);
});
</script>
<template>
  <button ref="anchor" type="button" v-bind="$attrs" class="control-trigger" :disabled="disabled"
          :popovertarget="id" aria-haspopup="dialog" :aria-expanded="open">
    <slot name="trigger" />
  </button>
  <div :id="id" ref="popup" popover="auto" class="composer-popup" role="dialog" :aria-label="label"
       @beforetoggle="toggle" @keydown="keys">
    <slot v-if="open" :close="close" />
  </div>
</template>

<style>
.ml-agent .control-trigger, .ml-agent .composer-popup button, .ml-agent [data-plan], .ml-agent [data-mode] {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  color: inherit;
  border: 0;
  border-radius: 9px;
  font: inherit;
  cursor: pointer;
  background: none;
  gap: 5px;
  padding: 5px 7px;
}
.ml-agent :is(.control-trigger, .composer-popup button, [data-plan], [data-mode]):enabled:hover {
  background: var(--wash);
  color: var(--l-text);
}
.ml-agent :is(.control-trigger, .composer-popup button, [data-plan], [data-mode]):disabled {
  cursor: default;
  opacity: .6;
}
.ml-agent :is(.control-trigger, .composer-popup button, [data-plan], [data-mode]):focus-visible {
  outline: 2px solid var(--l-accent);
  outline-offset: -2px;
}
.ml-agent .composer-popup {
  position: fixed;
  inset: auto;
  margin: 0;
  color: var(--l-text);
  background: color-mix(in srgb, var(--l-surface) 97%, var(--l-text));
  padding: 6px;
  box-sizing: border-box;
  border: 1px solid var(--l-line-strong);
  border-radius: 15px;
  box-shadow: var(--l-shadow, 0 12px 36px #0002, 0 2px 8px #0001);
  overflow: auto;
  overscroll-behavior: contain;
  font-size: 13px;
  line-height: 1.45;
  text-align: left;
  scrollbar-width: thin;
  opacity: 0;
  transform: translateY(5px) scale(.985);
  transition: opacity 130ms var(--l-ease, ease-out), transform 145ms cubic-bezier(.16, 1, .3, 1),
    display 130ms allow-discrete, overlay 130ms allow-discrete;
}
.ml-agent .composer-popup:popover-open {
  opacity: 1;
  transform: translateY(0) scale(1);
}
@starting-style {
  .ml-agent .composer-popup:popover-open {
    opacity: 0;
    transform: translateY(6px) scale(.98);
  }
}
.ml-agent .composer-popup [role=menu] > button {
  display: flex;
  width: 100%;
  text-align: left;
  padding: 7px 9px;
  gap: 9px;
  border-radius: 11px;
}
.ml-agent .composer-popup button[aria-checked=true] { background: var(--wash); }
.ml-agent .composer-popup button svg { flex: none; width: 15px; height: 15px; }
.ml-agent .composer-popup .choice-copy { flex: 1; min-width: 0; }
.ml-agent .choice-copy b { font-weight: 550; }
.ml-agent .choice-copy small { font-size: 11.5px; margin-top: 1px; line-height: 1.45; }
.ml-agent :is(.rose, .intense) {
  background-image: linear-gradient(108deg, var(--end) 10%, var(--mid) 34%, var(--light) 47%, var(--mid) 60%, var(--end) 90%);
  background-size: 230% 100%;
  background-clip: text;
  color: transparent;
  font-weight: 600;
  animation: ml-glint 5.6s ease-in-out infinite alternate;
}
.ml-agent .rose { --end: #b33150; --mid: #c24646; --light: #9d345f; }
.ml-agent .intense { --end: #026750; --mid: #08766c; --light: #366c40; }
:root[data-theme=dark] .ml-agent .rose { --end: #ff918f; --mid: #ffb0b7; --light: #ffe0cb; }
:root[data-theme=dark] .ml-agent .intense { --end: #63e3c4; --mid: #89f4c9; --light: #e6ffe3; }
@keyframes ml-glint { from { background-position: 0 50%; } to { background-position: 100% 50%; } }
@media (prefers-reduced-motion: reduce) {
  .ml-agent :is(.composer-popup, .composer-popup:popover-open, .rose, .intense) { animation: none; transition: none; }
}
@media (forced-colors: active) {
  .ml-agent :is(.rose, .intense) { background: none; color: ButtonText; }
}
</style>
