<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Definition } from '../../../electron/composition/tree';
import { connector } from './board';

const props = defineProps<{ shape?: Definition['shape']; sockets?: string[]; small?: boolean; flatTop?: boolean }>();
const outline = ref<SVGPathElement>();
// The same curve, traversed in opposite directions, makes the two halves
// of every seam. It stays constant as the cap or an inner stack grows.
function notch(x: number, reverse = false) {
  const { left, width, depth:d } = props.small ? { left:16, width:24, depth:3.5 } : connector;
  const step = reverse ? -1 : 1, span = width - 16;
  return `H${x + left + (reverse ? width : 0)}
    c${step*4} 0 ${step*4} ${d} ${step*8} ${d}h${step*span}
    c${step*4} 0 ${step*4} ${-d} ${step*8} ${-d}`;
}
function draw() {
  const path = outline.value;
  const shell = path?.parentElement?.parentElement;
  if (!shell || !path || !shell.offsetWidth) return;
  // With sockets, the first HTML child is the cap and each subsequent
  // child measures an open mouth. Children may protrude past the cap.
  const [, cap, ...bays] = Array.from(shell.children) as HTMLElement[];
  const width = (props.sockets ? cap : shell).offsetWidth, height = shell.offsetHeight;
  const r = props.small ? 4 : 6;
  const top = props.flatTop ? '' : notch(0);
  let shape: string;
  if (props.shape === 'predicate' && !props.sockets?.length) {
    const bevel = props.small ? 8 : 11;
    shape = `M${bevel} 0${top}H${width-bevel}L${width} ${height/2}l${-bevel} ${height/2}
      ${notch(0,true)}H${bevel}L0 ${height/2}Z`;
  } else {
    shape = `M${r} 0${top}H${width-r}q${r} 0 ${r} ${r}`;
    if (props.sockets) for (const bay of bays) {
      const x = bay.offsetLeft, y = bay.offsetTop;
      // A folding slot clips its children. Follow the visible mouth, not
      // the full child stack, until its connectors can meet again.
      if (bay.inert && bay.offsetHeight < bay.scrollHeight) {
        const h = bay.offsetHeight;
        if (h > 0) {
          const seam = h >= 2*r;
          shape += `V${y-r}q0 ${r} ${-r} ${r}${seam ? notch(x,true) : ''}
            H${x}v${h}${seam ? notch(x) : ''}H${width-r}q${r} 0 ${r} ${r}`;
        }
        continue;
      }
      shape += `V${y-r}q0 ${r} ${-r} ${r}${notch(x,true)}`;
      // Trace the left side of the actual inserted shapes, including
      // the sloping shoulders of predicates and adjacent rounded caps.
      for (const child of Array.from(bay.children) as HTMLElement[]) {
        const h = child.offsetHeight;
        shape += child.dataset.profile === 'predicate'
          ? `H${x+11}l-11 ${h/2}l11 ${h/2}`
          : `H${x+r}q${-r} 0 ${-r} ${r}v${h-2*r}q0 ${r} ${r} ${r}`;
      }
      shape += `${notch(x)}H${width-r}q${r} 0 ${r} ${r}`;
    }
    shape += `V${height-r}q0 ${r} ${-r} ${r}${notch(0,true)}
      H${r}q${-r} 0 ${-r} ${-r}V${r}q0 ${-r} ${r} ${-r}Z`;
  }
  path.setAttribute('d',shape);
}
const observer = new ResizeObserver(draw);
function observe() {
  observer.disconnect();
  const shell = outline.value?.parentElement?.parentElement;
  if (!shell) return;
  observer.observe(shell);
  if (props.sockets) for (const el of shell.children) if (el instanceof HTMLElement) observer.observe(el);
}
onMounted(observe);
watch(() => [props.sockets, props.shape, props.flatTop], observe, { flush:'post' });
onBeforeUnmount(() => observer.disconnect());
</script>
<template>
  <svg class="contour" aria-hidden="true"><path ref="outline" stroke-linejoin="round"/></svg>
</template>
<style scoped>
.contour {
  position:absolute; inset:0; width:100%; height:100%; overflow:visible; pointer-events:none;
  fill:color-mix(in srgb,var(--piece,var(--l-text-3)) 22%, var(--l-surface));
  stroke:color-mix(in srgb,var(--piece,var(--l-text-3)) 63%, var(--l-line));
  stroke-width:1px; transition:fill var(--l-motion),stroke var(--l-fast),stroke-width var(--l-motion) var(--l-ease);
}
</style>
