import { computed, onBeforeUnmount, onDeactivated, reactive, ref, watch } from 'vue';
import { textureFile } from '../../../electron/texture';
import { t } from '../../../electron/i18n';
import type { Theme } from '../../../electron/api';
import type { ParticleDraft } from './editor';
import { settings } from '../settings';
import { ParticleSimulation, TICK } from './sim';
import { compileGuide, type Guide } from './sim/guide';
import { object } from './sim/molang';
import type { ParticleFrame } from './billboards';
import type { usePreviews } from '../previews';
import { decode } from '../renderer/resolve';

export function useParticlePlayback(props: { session: string; particle?: ParticleDraft; resource: string; theme?: Theme },
    cache: ReturnType<typeof usePreviews> | undefined, draw: () => void) {
  const state = reactive({
    playing: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    loop: true, speed: '1', seed: 42, duration: '5', frame: 0, count: 0, busy: false,
    warning: '', contrast: false, guide: true,
  });
  const theme = computed<Theme>(() => props.theme ?? settings.theme);
  const lightBackdrop = computed(() => (theme.value === 'light') !== state.contrast);
  const end = () => Number(state.duration) * 60;
  let sim: ParticleSimulation | undefined;
  let guide: ReturnType<typeof compileGuide> | undefined;
  let guideKey = '';
  const guideNote = ref<Guide['note']>('');
  const localSpace = ref(false);
  watch(theme, () => { state.contrast = false; });
  watch([() => state.guide, lightBackdrop], draw);
  let previous = 0, remainder = 0, stopped = false;
  let seekTo: number | undefined;
  let rebuild = false;
  let image: HTMLImageElement | undefined;
  let loadingImage = false;
  // Only the last three decoded sprites stay hot while switching particle
  // documents. The existing thumbnail stamp includes file and import revisions.
  const sprites = new Map<string, HTMLImageElement>();
  const missing = ref(false);
  const coverageLimit = ref(false);
  const warnings = ref<string[]>([]);
  watch(() => {
    const notes = warnings.value.filter(id => id !== 'budget');
    const note = state.guide && guideNote.value;
    return [missing.value && t('particlePreview.missing'),
      note && t(note === 'partial' ? 'particlePreview.partialDirection' : `particlePreview.${note}`),
      localSpace.value && t('particlePreview.local'),
      (coverageLimit.value || warnings.value.includes('budget')) && t('particlePreview.budget'),
      notes.length && t('particlePreview.partial', { detail: notes.slice(0,4).join(', ').slice(0,180) })]
      .filter(Boolean).join('\n');
  }, value => { state.warning = value; });
  const texturePath = computed(() => {
    const name = props.particle?.texture;
    if (!name || !cache) return;
    const catalog = cache.catalog.value;
    const path = textureFile((catalog.roots.rp ?? '')+name,p=>catalog.objects.some(row=>row.path===p));
    return catalog.objects.some(row => row.kind === 'texture' && row.path === path) ? path : undefined;
  });
  const awake = ref(true);
  const stamp = computed(() => texturePath.value && cache?.stamp(texturePath.value));
  watch([texturePath, stamp, awake, () => !!props.particle], async ([path, key, active, valid], _, cleanup) => {
    let stale = false;
    cleanup(() => { stale = true; });
    if (!valid || !active || !path || !cache) {
      image = undefined;
      loadingImage = false;
      if (!valid || !active) sprites.clear();
      missing.value = valid && active && !path;
      draw();
      return;
    }
    loadingImage = true;
    try {
      let next = key ? sprites.get(key) : undefined;
      if (!next) {
        const disk = await window.desktop.readDocument(props.session,path);
        if (stale) return;
        const preview = await cache.preview(path, disk, 1024);
        if (stale) return;
        next = await decode(preview.url);
        if (stale) return;
      }
      if (key) {
        sprites.delete(key);
        sprites.set(key, next);
        if (sprites.size > 3) sprites.delete(sprites.keys().next().value!);
      }
      image = next;
      missing.value = false;
    } catch {
      if (stale) return;
      image = undefined;
      missing.value = true;
    } finally {
      if (!stale) { loadingImage = false; draw(); }
    }
  }, { immediate: true });

  function seek(frame: number) {
    state.frame = seekTo = Math.max(0, Math.min(end(), Math.round(frame)));
    state.busy = true;
    previous = remainder = 0;
    stopped = false;
    draw();
  }
  function release() {
    sim = undefined;
    previous = remainder = 0;
    warnings.value = [];
    state.busy = false;
  }
  function reset() {
    release();
    guide = undefined;
    guideKey = guideNote.value = '';
    localSpace.value = false;
    stopped = false;
    state.count = state.frame = 0;
    state.playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    seekTo = 0;
  }
  watch(() => props.resource, reset);
  watch([() => props.particle, () => state.seed], ([draft]) => {
    if (!draft) { reset(); return; }
    const components = object(object(draft.data.particle_effect).components);
    const space = object(components['minecraft:emitter_local_space']);
    localSpace.value = !!(space.position || space.rotation || space.velocity);
    const key = JSON.stringify([state.seed,components['minecraft:particle_initial_speed'],
      ...Object.entries(components).filter(([id]) => id.startsWith('minecraft:emitter_shape_'))]);
    if (key !== guideKey) {
      guideKey = key;
      guide = compileGuide(draft.data, state.seed);
    }
    rebuild = true;
    if (!stopped) seek(state.frame);
    else draw();
  }, { immediate: true });
  watch(() => state.duration, () => {
    if (state.frame >= end()) seek(state.playing ? 0 : end());
  });
  onDeactivated(() => {
    awake.value = false;
    release();
  });
  onBeforeUnmount(release);
  function activate() {
    awake.value = true;
    if (!stopped) seek(state.frame);
  }
  function action(name: 'play' | 'stop' | 'restart' | 'step' | 'loop') {
    if (name === 'loop') { state.loop = !state.loop; return; }
    if (name === 'stop') {
      release();
      stopped = true;
      state.playing = false;
      state.frame = state.count = 0;
      seekTo = undefined;
    } else if (name === 'step') {
      state.playing = false;
      seek(state.frame >= end() ? 0 : state.frame + 1);
    } else if (name === 'restart' || !state.playing) {
      if (name === 'restart' || stopped || state.frame >= end() || sim?.done) seek(0);
      state.playing = true;
    } else state.playing = false;
    previous = 0;
    draw();
  }
  function scrub(frame: number) {
    state.playing = false;
    seek(frame);
  }

  // The shared camera owns the only frame callback. Rebuilds coalesce per frame.
  // Leave the previously rendered pixels intact during a long seek.
  function tick(now: number, invalidated: boolean, render: (frame: ParticleFrame) => boolean | undefined) {
    const draft = props.particle;
    if (!draft || !awake.value) return false;
    const present = (particles: ParticleFrame['particles']) => {
      const shape = state.guide ? guide?.(sim?.emitter,sim?.time) : undefined;
      guideNote.value = shape?.note ?? '';
      coverageLimit.value = !!render({ particles, facing: draft.facing, material: draft.material, image:loadingImage ? undefined : image,
        guide:shape, light:lightBackdrop.value });
    };
    // The texture may still be decoding for a different document. Replace
    // the old shape immediately without submitting any sprites until ready.
    if (stopped || loadingImage) { present([]); return false; }
    if (rebuild || !sim) {
      sim = new ParticleSimulation(draft.data, state.seed);
      rebuild = false;
    }
    if (seekTo !== undefined) {
      const target = seekTo * TICK;
      const started = performance.now();
      let ready = false;
      for (let i = 0; i < 360; i++) {
        if (sim.seek(target, 1) || sim.done) { ready = true; break; }
        if (performance.now() - started >= 5) break;
      }
      if (!ready) { state.busy = true; return true; }
      state.busy = false;
      seekTo = undefined;
    } else if (state.playing && previous) {
      remainder = Math.min(6, remainder + Math.max(0,now-previous) * .06 * Number(state.speed));
      const ticks = Math.min(Math.floor(remainder), end() - state.frame);
      // High refresh and slow playback often produce several callbacks per
      // simulated tick. Still repaint immediately on camera or texture changes.
      if (!ticks && !invalidated && state.frame < end()) {
        previous = now;
        return true;
      }
      if (ticks > 0) {
        const start = performance.now();
        for (let i = 0; i < ticks; i++) {
          sim.step();
          remainder--;
          if (performance.now() - start >= 8) break;
        }
        state.frame = Math.round(sim.time / TICK);
      }
    }
    previous = now;
    state.count = sim.particles.length;
    if (sim.warnings.size !== warnings.value.length || warnings.value.some(id => !sim!.warnings.has(id))) {
      warnings.value = [...sim.warnings];
    }
    present(sim.particles);
    if (state.playing && (sim.done || state.frame >= end())) {
      if (state.loop && sim.time > 0) seek(0);
      else state.playing = false;
    }
    return state.playing;
  }
  return { state, lightBackdrop, action, scrub, tick, activate, guideNote };
}

export type Playback = ReturnType<typeof useParticlePlayback>;
