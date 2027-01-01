import { windowVisibility } from './windowVisibility';
import { inject, watch, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, type Ref } from 'vue';

const half = Math.PI / 2;
const home = { yaw: 0.63, pitch: 0.44 };
export const directions = {
  X: [half, 0],
  '-X': [-half, 0],
  Y: [0, half],
  '-Y': [0, -half],
  Z: [0, 0],
  '-Z': [Math.PI, 0],
} as const;
export type Axis = keyof typeof directions;
export type PreviewMode = '3D' | '2D';
export interface View {
  yaw: number;
  pitch: number;
  ortho: number;
  zoom: number;
  imageZoom: number;
  blend: number;
  /** Fraction of the journey from the orbit camera to the player's eyes. */
  eyes?: number;
  /** Progress of the incoming view when switching between unrelated mounts. */
  enter?: number;
}
export const imageFit = 0.68;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
export function smooth(from: number, to: number, value: number) {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

// Interrupt a transition at its last displayed value, even on a rapid reversal.
function track(initial: number, easeOut = false) {
  let start = initial,
    time = 0,
    duration = 0;
  return {
    value: initial,
    target: initial,
    to(target: number, ms = 0) {
      start = this.value;
      this.target = target;
      time = performance.now();
      duration = ms;
      if (!ms) this.value = target;
    },
    tick(now: number) {
      if (this.value === this.target) return;
      const t = clamp((now - time) / duration, 0, 1);
      const f = easeOut ? 1 - (1 - t) ** 3 : smooth(0, 1, t);
      this.value = t === 1 ? this.target : start + (this.target - start) * f;
    },
  };
}

// Shared by the preview canvas and the world editor orientation widget.
export function previewOrbit(
  rotate:(dx:number,dy:number)=>void,
  enabled:()=>boolean,
  fixed:()=>boolean=()=>false,
  button:0|2=0
){
  const mask = button === 2 ? 2 : 1;
  let pointer: { id: number; x: number; y: number } | undefined;
  let dragged = false;
  const dragging = ref(false);
  function stop() {
    pointer = undefined;
    dragging.value = false;
  }
  const orbit: Record<string, (event: PointerEvent) => void> = {
    pointerdown(event: PointerEvent) {
      if (event.button !== button || !event.isPrimary || !enabled()) return;
      dragged = false;
      if (fixed()) return;
      if (button === 2) event.preventDefault();
      const target = (event.target as Element).closest('button') ?? (event.currentTarget as Element);
      target.setPointerCapture(event.pointerId);
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      dragging.value = true;
    },
    pointermove(event: PointerEvent) {
      if (!pointer || pointer.id !== event.pointerId || !enabled()) return;
      if (!(event.buttons & mask)) { stop(); return; }
      const dx = event.clientX - pointer.x,
        dy = event.clientY - pointer.y;
      if (!dragged && Math.hypot(dx, dy) < 3) return;
      dragged = true;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      rotate(dx, dy);
    },
    pointerup: releasePointer,
    pointercancel: releasePointer,
    lostpointercapture: releasePointer,
  };
  if (button === 2) {
    orbit.contextmenu = (event: MouseEvent) => { event.preventDefault(); };
  }
  function releasePointer(event: PointerEvent) {
    if (event.pointerId === pointer?.id) stop();
  }
  function ignoreDragClick(event: MouseEvent) {
    if (dragged && event.detail) event.stopPropagation();
  }
  return {orbit,ignoreDragClick,dragging,get dragged(){return dragged;}};
}

export function usePreviewCamera(
  render: (view: View, now: number, invalidated: boolean) => boolean,
  canvas: Ref<HTMLCanvasElement | undefined>,
  initial: () => Pick<View, 'yaw' | 'pitch'> = () => home,
  explicitPlayback: () => boolean = () => false
) {
  const mode = ref<PreviewMode>('3D');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const yaw = track(initial().yaw),
    pitch = track(initial().pitch),
    ortho = track(0);
  const zoom = track(0, true),
    imageZoom = track(0, true),
    blend = track(0),
    eyes = track(0),
    enter = track(1);
  const tracks = [yaw, pitch, ortho, zoom, imageZoom, blend, eyes, enter];
  const view = shallowRef<View>({ ...home, ortho: 0, zoom: 1, imageZoom: 1, blend: 0 });
  let frame = 0,
    frontYaw = 0;
  let active = true,
    visible = false;
  const hostVisible = inject(windowVisibility, ref<boolean>());
  function drawable() {
    const owner = canvas.value?.ownerDocument ?? document;
    return active && visible && (owner === document ? hostVisible.value ?? !owner.hidden : !owner.hidden);
  }
  function schedule() {
    if (drawable()) draw();
    else {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  });
  watch(hostVisible, schedule, { flush: 'sync' });
  onMounted(() => {
    observer.observe(canvas.value!.parentElement!);
    document.addEventListener('visibilitychange', schedule);
    motion.addEventListener('change', schedule);
  });
  onDeactivated(() => {
    active = false;
    schedule();
  });
  onActivated(() => {
    active = true;
    schedule();
  });
  let invalidated = true;
  function draw() {
    invalidated = true;
    requestFrame();
  }
  function requestFrame() {
    if (!frame && drawable()) frame = requestAnimationFrame(update);
  }
  function update(now: number) {
    frame = 0;
    if (!drawable()) return;
    for (const t of tracks) t.tick(motion.matches ? Infinity : now);
    // Keep the 3D orbit intact while moving to the front of the original image.
    const front = smooth(0, 0.76, blend.value);
    const next = {
      yaw: yaw.value + (frontYaw - yaw.value) * front,
      pitch: pitch.value * (1 - front),
      ortho: ortho.value + (1 - ortho.value) * front,
      zoom: Math.exp(zoom.value),
      imageZoom: Math.exp(imageZoom.value),
      blend: blend.value,
      eyes: eyes.value === eyes.target ? undefined : eyes.value,
      enter: enter.value === 1 ? undefined : enter.value,
    };
    if ((Object.keys(next) as (keyof View)[]).some((key) => view.value[key] !== next[key])) {
      view.value = next;
      invalidated = true;
    }
    const animate = !motion.matches || explicitPlayback();
    const changed = invalidated;
    invalidated = false;
    const animated = render(view.value, animate ? now : 0, changed);
    if ((animated && animate) || tracks.some((t) => t.value !== t.target)) requestFrame();
  }
  function aim(x: number, y: number, orthographic: boolean, ms: number) {
    yaw.to(yaw.value + wrap(x - yaw.value), ms);
    pitch.to(y, ms);
    ortho.to(orthographic ? 1 : 0, ms);
    draw();
  }
  function align(axis: Axis) {
    const [x, y] = directions[axis];
    aim(x, y, true, 330);
  }
  function rotate(dx: number, dy: number) {
    yaw.to(yaw.value - dx * 0.011);
    pitch.to(clamp(pitch.value + dy * 0.011, -half, half));
    if (ortho.target !== 0) ortho.to(0, 190);
    draw();
  }
  function scale(delta: number) {
    const flat = mode.value === '2D';
    const z = flat ? imageZoom : zoom;
    z.to(clamp(z.target + delta, Math.log(flat ? 0.15 : 0.28), Math.log(flat ? 6 : 5)), 185);
    draw();
  }
  function reset(immediate = false) {
    if (immediate) {
      mode.value = '3D';
      blend.to(0);
      imageZoom.to(0);
      eyes.to(0);
      enter.to(1);
    }
    if (mode.value === '2D') imageZoom.to(0, 260);
    else {
      aim(initial().yaw, initial().pitch, false, immediate ? 0 : 360);
      zoom.to(0, immediate ? 0 : 360);
    }
    draw();
  }
  function changePose(first: boolean, travel: boolean, crossfade: boolean) {
    const target = Number(first);
    // Retain the orbit on entry into first person. A quick reversal continues
    // from the most recently rendered eye position, including fractional zoom.
    if (travel) {
      eyes.to(target, 620 * Math.abs(eyes.value - target));
      if (!first && eyes.value === 1) aim(initial().yaw, initial().pitch, false, 0);
      else ortho.to(0, 175);
      zoom.to(0, 360);
    } else {
      eyes.to(target);
      aim(initial().yaw, initial().pitch, false, 0);
      zoom.to(0);
      if (crossfade) {
        yaw.to(initial().yaw + 0.24);
        zoom.to(Math.log(0.86));
        aim(initial().yaw, initial().pitch, false, 340);
        zoom.to(0, 340);
      }
    }
    enter.to(crossfade ? 0 : 1);
    if (crossfade) {
      // The next RAF can arrive after the entire fade (e.g. shader compilation).
      // Publish the start now so Preview also releases the frame in that case.
      view.value = { ...view.value, enter: 0 };
      enter.to(1, 265);
    }
    draw();
  }
  function switchMode(next: PreviewMode, animate: boolean) {
    if (next === mode.value) return;
    mode.value = next;
    const target = next === '2D' ? 1 : 0;
    // Keep one continuous path across ±π, including interrupted transitions.
    if (target && !blend.value) frontYaw = yaw.value - wrap(yaw.value);
    if (target) {
      eyes.to(eyes.target);
      enter.to(1);
    }
    blend.to(target, animate ? 490 * Math.abs(target - blend.value) : 0);
    draw();
  }
  onBeforeUnmount(() => {
    active = false;
    cancelAnimationFrame(frame);
    observer.disconnect();
    document.removeEventListener('visibilitychange', schedule);
    motion.removeEventListener('change', schedule);
  });
  return { view, mode, draw, rotate, align, scale, reset, changePose, switchMode, motion };
}
