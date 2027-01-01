<script setup lang="ts">
import { t, failure, type SimpleKey, type Text } from '../../electron/i18n';
import { computed, inject, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue';
import { LButton, LMenu, LSegmentedControl, LTooltip, type MenuItem } from 'lattice-ui';
import type { Item } from './items';
import type { Pose } from '../../electron/platforms/bedrock/animation';
import type { PreviewBone } from './renderer/animation';
import type { Stage } from './voxel/editor';
import { usePreviews } from './previews';
import { errorMessage } from '../start/projects';
import type { viewport, CollisionBox } from './viewport';
import { usePreviewDiagnostics } from './previewDiagnostics';
import { imageFit, smooth, usePreviewCamera, previewOrbit, type View } from './previewCamera';
import { blockSource, decode, linkedSource, wearLimb, type BlockInput } from './renderer/resolve';
import type { Method } from './renderer/surface';
import type { Hand, Preset } from './renderer/pose';
import { localReference, type Reference } from './renderer/reference';
import ViewGizmo from './ViewGizmo.vue';
import PlaybackBar from './particles/PlaybackBar.vue';
import { useParticlePlayback } from './particles/playback';
import type { ParticleDraft } from './particles/editor';
import type { DiskFile, Theme } from '../../electron/api';
import { previewSource } from './renderer/previewSource';
import { faceEditingKey, type FaceHighlight } from './blocks/faceEditing';
import { fullCube, geometry, geometryId, type Face } from '../../electron/platforms/bedrock/blocks/materials';

const props = defineProps<{
  session: string;
  resource: string;
  draft?: string;
  png?: string;
  iconPath?: string;
  pngHash?: string;
  model?: string;
  modelId?: string;
  material?: string;
  materialImage?: Pick<DiskFile,'content'|'hash'>;
  materialMethod?: Method;
  attachment?: string;
  item?: Item;
  block?: BlockInput;
  particle?: ParticleDraft;
  theme?: Theme;
  face?: Face;
  playerOnly?: boolean;
  entity?: boolean;
  collision?: CollisionBox;
  motionPose?: Pose | (() => Pose);
  selectedBone?: string;
  tools?:Stage;
  standalone: boolean;
}>();
const emit = defineEmits<{
  selectFace: [face: Face | undefined];
  bones: [bones: PreviewBone[]];
  selectBone: [name: string];
  perspective: [scene: Scene];
}>();
const cube = computed(() => !!props.block && fullCube(geometryId(props.block.data[geometry])));
const editing = inject(faceEditingKey, undefined);
const highlight = computed<FaceHighlight | undefined>(() => {
  if (!cube.value || preset.value !== 'studio') return;
  return editing?.target.value?.highlight() ?? (props.face && { face:props.face, group:[props.face], dragging:false });
});
const animating = computed(() => !!props.motionPose || !!props.tools?.model);
const currentPose = computed(() => typeof props.motionPose==='function' ? props.motionPose() : props.motionPose);
const cache = props.playerOnly && !animating.value ? undefined : usePreviews();
const canvas = ref<HTMLCanvasElement>();
const outgoing = ref<HTMLCanvasElement>();
let renderer: ReturnType<typeof viewport> | undefined;
const problem = ref<Text>('');
const reports = usePreviewDiagnostics();
const showBounds = ref(false);
function failed(error:unknown, runtime=false) {
  const message=errorMessage(error);
  const key=typeof message==='string'?'':message.key;
  const fatal=runtime || !key || key==='preview.webgl' || key==='preview.lost';
  if(fatal)problem.value = message;
  const path = !fatal && props.model && !props.model.startsWith('@') ? props.model : props.resource;
  reports.report(path,message,fatal);
  return fatal;
}
let contextLost=false;
function lost(){
  if(disposed)return;
  contextLost=true;
  cancelPending();
  // GPU handles from this context cannot be deleted in its successor.
  // Release the scene while the old context is lost, then rebuild on restore.
  renderer?.dispose();
  renderer=undefined;
  clearScene();
  failed(failure('preview.lost'),true);
}
function restored() {
  contextLost=false;
  problem.value='';
  reports.clear();
  scheduleLoad();
  draw();
}
const sceneReady = ref(false);
const showGrid = ref(true);
type Scene = Extract<Preset, 'studio' | 'first' | 'third' | 'wear'>;
const defaultScene = ():Scene => props.playerOnly ? 'third' :
  props.model && wearLimb(props.item?.components['minecraft:wearable']) ? 'wear' : 'studio';
const preset = ref<Scene>(defaultScene());
// Slots are relative to the player. Only the pose and camera need a physical side.
const sides = { main: 'right', off: 'left' } as const satisfies Record<string, Hand>;
const slot = ref<keyof typeof sides>('main');
const hand = computed(() => sides[slot.value]);
const arms = ref<'wide' | 'slim'>('wide');
const slim = computed(() => arms.value === 'slim');
const outer = ref(true);
const reference = shallowRef<Reference>({});
const steve = computed(() => (slim.value ? reference.value.slim : reference.value.wide));
const foil = computed(() => (preset.value === 'wear' ? 'armor' : 'item'));
const playerView = computed(() => preset.value === 'third' || preset.value === 'wear');
const fixed = computed(() => preset.value === 'first');
const source = computed(() => !!(props.model || props.png || props.block));
const holding = computed(() => (preset.value === 'first' || preset.value === 'third') && source.value);
const blockItem = computed(() => !!props.block && holding.value);
const glint = computed(() => !animating.value && !!props.item?.glint && source.value && !props.block);
const wearSlot = computed(() => wearLimb(props.item?.components['minecraft:wearable']));
const handheld = computed(() => props.item?.components['minecraft:hand_equipped'] === true);

function option<T extends string>(value: T, key: SimpleKey) {
  const label = t(key);
  return { value, label, tooltip: label };
}
const scenes = computed(() => [
  option('studio', 'preview.studio'),
  option('first', 'preview.first'),
  option('third', 'preview.third'),
  ...(props.model && !props.block ? [option('wear', 'preview.wear')] : []),
  ...(props.png && !props.block ? [option('icon', 'preview.icon')] : []),
]);
const handLabel = computed(() => t(slot.value === 'main' ? 'preview.mainHand' : 'preview.offHand'));
const widthLabel = computed(() => t(slim.value ? 'preview.slim' : 'preview.wide'));
const nextHand = computed(() => t(slot.value === 'main' ? 'preview.useOff' : 'preview.useMain'));
const nextWidth = computed(() => t(slim.value ? 'preview.useWide' : 'preview.useSlim'));
function swapHand() {
  slot.value = slot.value === 'main' ? 'off' : 'main';
}
function swapWidth() {
  arms.value = slim.value ? 'wide' : 'slim';
}
let swingAt: number | undefined;
function swing() {
  swingAt = performance.now();
  draw();
}
function render(state: View, now: number, invalidated = true) {
  try { return drawFrame(state,now,invalidated); }
  catch (error) { failed(error,true); return false; }
}
function drawFrame(state: View, now: number, invalidated: boolean) {
  if (state.blend === 1 || !renderer || !hasScene.value) return false;
  if (props.particle) return playback.tick(now, invalidated, frame => renderer!.renderParticles(state, showGrid.value, frame));
  const progress = swingAt === undefined || !now ? 1 : Math.max(0, (now - swingAt) / 360);
  if (progress >= 1 || !holding.value) swingAt = undefined;
  renderer.render(state, showGrid.value, {
    preset: preset.value,
    hand: hand.value,
    slim: slim.value,
    outer: outer.value,
    glint: glint.value,
    time: now,
    swing: swingAt === undefined ? 0 : progress,
  }, highlight.value, currentPose.value, props.selectedBone, undefined, showBounds.value ? props.collision : undefined,props.tools);
  return glint.value || swingAt !== undefined;
}
const { view, mode, draw, rotate, align, scale, reset, changePose, switchMode, motion } = usePreviewCamera(
  render,
  canvas,
  () => (playerView.value ? { yaw: hand.value === 'right' ? -0.42 : 0.42, pitch: 0.15 } : { yaw: 0.63, pitch: 0.44 }),
  () => !!props.particle
);
const playback = useParticlePlayback(props, cache, draw);
const particleReports = usePreviewDiagnostics();
watch(() => props.particle && playback.state.warning, warning => {
  if (warning) particleReports.report(props.resource,warning,false,'warning');
  else particleReports.clear();
});
watch([showBounds, () => props.collision, showGrid, hand, slim, outer, glint, problem, highlight], draw);
// Sampling and selection affect only the current GPU scene, never the file
// request, mesh cache key, framing or orbit.
watch([currentPose, () => props.selectedBone,()=>props.tools], draw);
const hasScene = computed(() => sceneReady.value && !problem.value);
const blend = computed(() => (hasScene.value && props.png ? view.value.blend : Number(mode.value === '2D')));
// A flattened sprite and the source PNG have identical texels. Crossfading
// them would apply transparency twice, darkening the final few frames.
const imageOpacity = computed(() => props.model ? smooth(.56, .96, blend.value) : Number(blend.value === 1));
const scene = computed<Scene | 'icon'>(() => mode.value === '2D' ? 'icon' : preset.value);
const activeIndex = computed(() => source.value ? scenes.value.findIndex(s => s.value === scene.value) : 0);
function releaseFrame() {
  if (outgoing.value?.width) outgoing.value.width = outgoing.value.height = 0;
}
// A worn model can be split across bones, while a studio model is one mesh.
// Retain a single frame just for the dissolve between incompatible mounts.
function retainFrame() {
  const source = canvas.value, frame = outgoing.value;
  const ctx = frame?.getContext('2d');
  if (!source || !frame || !ctx || !renderer || !source.width) return false;
  frame.width = source.width;
  frame.height = source.height;
  render(view.value, performance.now());
  ctx.drawImage(source, 0, 0);
  return true;
}
watch(() => view.value.enter, value => { if (value === undefined) releaseFrame(); });
onDeactivated(releaseFrame);
function selectScene(next: Scene | 'icon') {
  if (next === scene.value) return;
  releaseFrame();
  swingAt = undefined;
  const animate = hasScene.value && !motion.matches;
  if (next !== 'icon' && next !== preset.value) {
    const move = animate && mode.value === '3D' && !blend.value;
    const travel = move && ((preset.value === 'third' && next === 'first') ||
      (preset.value === 'first' && next === 'third'));
    const fade = move && !travel && retainFrame();
    preset.value = next;
    changePose(next === 'first', travel, fade);
  }
  // Going back to the same 3D preset restores its saved orbit and zoom.
  switchMode(next === 'icon' ? '2D' : '3D', animate);
}

// A docked asset inspector can be narrower than the camera controls alone.
// Keep mode selection visible and put only the secondary actions in one menu.
const compact = ref(false);
const sizeObserver = new ResizeObserver(([{ contentRect: { width, height } }]) => {
  compact.value = width < 260 || (height < 204 && width < 435);
});
onMounted(() => sizeObserver.observe(canvas.value!.parentElement!));
const compactActions = computed(() => {
  const actions: (MenuItem & { run?: () => void })[] = [];
  const checked = (on: boolean) => on ? 'check' as const : undefined;
  if (mode.value === '3D' && holding.value) {
    actions.push({ id: 'hand', label: nextHand.value, run: swapHand });
    if (!animating.value && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      actions.push({ id: 'swing', label: t('preview.swing'), run: swing });
    }
    actions.push({ id: 'hand-end', label: '', separator: true });
  }
  if (mode.value === '3D' && playerView.value) {
    actions.push({ id: 'arms', label: nextWidth.value, run: swapWidth });
    actions.push({ id: 'outer', label: t('preview.outer'), icon: checked(outer.value), run: () => { outer.value = !outer.value; } },
      { id: 'player-end', label: '', separator: true });
  }
  if (mode.value === '3D' && !fixed.value) {
    actions.push({ id: 'grid', label: t('preview.grid'), icon: checked(showGrid.value), run: () => { showGrid.value = !showGrid.value; } });
  }
  actions.push(
    { id: 'out', label: t('preview.zoomOut'), icon: 'minus', run: () => scale(-0.2) },
    { id: 'in', label: t('preview.zoomIn'), icon: 'plus', run: () => scale(0.2) },
    { id: 'reset', label: t('preview.reset'), icon: 'reset', run: () => home() }
  );
  return actions;
});
function runCompactAction(id: string) {
  compactActions.value.find(action => action.id === id)?.run?.();
}

const rig = computed(() => animating.value && JSON.stringify([props.session, props.playerOnly, props.model,
  props.modelId, props.attachment, props.entity,!!props.tools?.model]));
const identity = computed(() => JSON.stringify([props.session,props.resource,rig.value]));
const request = computed(() => {
  if (props.particle) return { token: 'particle:' + identity.value, visual: 'particle', textures: [] as string[] };
  try {
    return previewSource(props,cache,blockItem.value,playerView.value,handheld.value,wearSlot.value);
  } catch (error) {
    return { token: JSON.stringify([identity.value,errorMessage(error)]), error };
  }
});
let update = 0;
let disposed = false;
let suspended = false;
let timer: number | undefined;
let presented: { key: string; visual: string; draft?: string } | undefined;
let inflight: { key: string; draft?: string; work: ReturnType<typeof load> } | undefined;
const readDisk = (path: string) => cache?.readDisk(path) ?? window.desktop.readDocument(props.session,path);

// Resolve into CPU-side data only. The caller owns the ticket and the GPU commit.
async function load(files: Map<string,DiskFile>, current: () => boolean) {
  const { block: input, model: sourceModel, modelId, draft, png, iconPath, resource, pngHash, material, attachment } = props;
  const read = (path: string) => files.has(path) ? Promise.resolve(files.get(path)!) : readDisk(path);
  const block = input && await blockSource(input,blockItem.value,cache!.catalog.value,read);
  if (input && !current()) return;
  const model = block?.path || sourceModel;
  const path = model || iconPath || resource;
  const id = block?.id || modelId || '';
  const disk = block?.disk ?? (model ? draft !== undefined ? { content:draft } : await read(model)
    : png ? { content:png,hash:pngHash } : undefined);
  const [generated,link,api,images] = await Promise.all([
    disk && cache!.mesh(path,!!model,id,disk,!!block,material?files.get(material):props.materialImage),
    model && !block ? linkedSource(attachment,props.materialImage?undefined:material,read,props.materialMethod,props.materialImage) : undefined,
    import('./viewport'),
    localReference(),
  ]);
  // The same verified request can be joined while its images are decoding.
  // Keep the work lazy so a GPU hit still needs no image decode.
  const prepare = async () => ({
    image: !model && png ? await decode(png) : undefined,
    surface: await (block ?? link)?.appearance(),
  });
  let pending: ReturnType<typeof prepare> | undefined;
  return { generated,link,api,images,block,appearance: () => pending ??= prepare() };
}
function cancelPending() {
  update++;
  window.clearTimeout(timer);
  reports.clear();
  inflight = undefined;
}
function clearScene() {
  sceneReady.value = false;
  presented = undefined;
  problem.value = '';
  reports.clear();
  renderer?.hide();
  if (animating.value) emit('bones', []);
}
function scheduleLoad() {
  if (disposed || suspended || contextLost || !canvas.value) return;
  const ticket = ++update;
  window.clearTimeout(timer);
  // Fold successive catalog, editor and native notifications into one check.
  timer = window.setTimeout(() => void refreshScene(ticket),sceneReady.value && !animating.value ? 40 : 0);
}
async function refreshScene(ticket: number) {
  const stale = () => disposed || suspended || ticket !== update;
  try {
    if (props.particle) {
      const [api, images] = await Promise.all([import('./viewport'), localReference()]);
      if (stale() || !canvas.value) return;
      renderer ??= api.viewport(canvas.value,draw,images);
      problem.value = '';
      reports.clear();
      sceneReady.value = true;
      draw();
      return;
    }
    const spec = request.value;
    if ('error' in spec) throw spec.error;
    const files = new Map<string,DiskFile>();
    let pixels = 0;
    for (const file of spec.textures) {
      if(file===props.material && props.materialImage)continue;
      const disk = await readDisk(file);
      if (stale()) return;
      if (disk.dimensions) pixels += disk.dimensions.width * disk.dimensions.height;
      if (pixels > 32 * 1024 * 1024) throw failure('preview.pixels');
      files.set(file,disk);
    }
    const key = JSON.stringify([spec.visual,[...files.values()].map(f=>f.hash),!!props.tools?.model]);
    const draft = props.draft;
    if (presented?.key === key && presented.draft === draft && !problem.value) {
      if (renderer && animating.value) emit('bones', props.entity && !props.model ? [] : renderer.bones());
      return;
    }
    if (props.tools?.model) {
      // Geometry lives in a dynamic buffer. Changing a texture never submits
      // the editable document to the worker or invalidates its vertex data.
      const png=props.materialImage??(props.material?files.get(props.material):undefined);
      const [api,image]=await Promise.all([import('./viewport'),png&&decode(png.content)]);
      if(stale()||!canvas.value)return;
      renderer??=api.viewport(canvas.value,draw);
      renderer.hide();
      renderer.editImage(image);
      presented={key,visual:spec.visual,draft};
      problem.value='';
      sceneReady.value=true;
      draw();
      return;
    }
    if (!inflight || inflight.key !== key || inflight.draft !== draft) {
      const current = () => inflight?.key === key && inflight.draft === draft;
      inflight = { key,draft,work:load(files,current) };
    }
    const next = await inflight.work;
    if (stale() || !canvas.value || !next) return;
    const { generated,link,api,images,block } = next;
    reference.value = images;
    renderer ??= api.viewport(canvas.value,draw,images);
    if (generated) {
      const shape = handheld.value ? 'handheld' : 'generated';
      const gpuKey = JSON.stringify([generated.key,block?.signature ?? link?.signature,shape]);
      // Even on a GPU hit we resolve the current files and verify their hashes.
      // Only the retained asset can skip image decoding, including multi-face blocks.
      if (!renderer.reuse(gpuKey,wearSlot.value)) {
        const { image, surface } = await next.appearance();
        const style = { shape, ...surface } as const;
        if (stale()) return;
        renderer.set(generated.data,image,style,gpuKey,wearSlot.value);
      }
    } else renderer.hide();
    reports.clear();
    problem.value = '';
    presented = { key,visual:spec.visual,draft };
    sceneReady.value = true;
    if (animating.value) emit('bones', props.entity&&!generated?[]:renderer.bones());
    draw();
  } catch (error) {
    if (stale()) return;
    clearScene();
    if(failed(error))return;
    // Invalid asset data can still use the camera, grid and collision overlay.
    try{
      const [api,images]=await Promise.all([import('./viewport'),localReference()]);
      if(stale()||!canvas.value)return;
      renderer??=api.viewport(canvas.value,draw,images);
      sceneReady.value=true;
      draw();
    }catch(runtime){if(!stale())failed(runtime,true);}
  } finally {
    if (!stale()) {
      inflight = undefined;
    }
  }
}
watch(
  [identity,rig,()=>props.tools?.key],
  ([,next,target],[,previous,prior]) => {
    cancelPending();
    // A different clip can use the exact same actor. Keep the rig mounted
    // while the new document's texture and mesh hashes are verified.
    if (!next || next !== previous) clearScene();
    swingAt = undefined;
    releaseFrame();
    // The editable mesh and the playback batch have different lifetimes,
    // but a trip to the timeline should keep the artist's studio camera.
    if (target && target===prior && preset.value==='studio') return;
    preset.value = defaultScene();
    reset(true);
  }
);
watch(() => props.resource,()=>{showBounds.value=false;});
watch(source, (available) => {
  if (!available && !props.playerOnly) {
    preset.value = 'studio';
    reset(true);
  }
});
watch(() => props.model, (model,previous) => {
  if (model && !previous && wearSlot.value && !animating.value) selectScene('wear');
  if (!model && preset.value === 'wear') {
    preset.value = 'studio';
    changePose(false, false, false);
  }
});
watch(() => props.png, (png) => {
  if (!png && mode.value === '2D') switchMode('3D', false);
});
watch(preset, () => {
  if (!source.value) {
    reset(true);
  }
});
watch(preset, value => { if (animating.value) emit('perspective', value); }, { immediate: true });
watch(hand, () => {
  if (playerView.value) reset();
});
watch([canvas, identity, () => request.value.token, () => props.draft],scheduleLoad,{ flush:'post' });
onDeactivated(() => {
  suspended = true;
  renderer?.cancelEdit();
  cancelPending();
  if (props.particle) clearScene();
});
onActivated(() => {
  if (!suspended) return;
  suspended = false;
  playback.activate();
  scheduleLoad();
});
onBeforeUnmount(() => {
  disposed = true;
  cancelPending();
  releaseFrame();
  sizeObserver.disconnect();
  renderer?.dispose();
  renderer = undefined;
});
const canvasOrbit=previewOrbit(rotate,()=>mode.value==='3D',()=>fixed.value,2);
const gizmoOrbit=previewOrbit(rotate,()=>mode.value==='3D',()=>fixed.value,0);
let pan:{x:number;y:number;id:number}|undefined;
function beginPan(e:PointerEvent){
  if(!props.tools||fixed.value||e.button!==1||!canvas.value)return;
  e.preventDefault();
  canvas.value.setPointerCapture(e.pointerId);
  pan={x:e.clientX,y:e.clientY,id:e.pointerId};
}
function movePan(e:PointerEvent){
  if(!pan||pan.id!==e.pointerId)return;
  renderer?.pan(e.clientX-pan.x,e.clientY-pan.y);
  pan.x=e.clientX;pan.y=e.clientY;
}
function home(){renderer?.resetEditor();reset();}
defineExpose({home});
function hitFace(event: MouseEvent) {
  if (!cube.value || preset.value !== 'studio' || mode.value !== '3D' || !hasScene.value
    || view.value.eyes !== undefined || (view.value.enter ?? 1) < 1) return;
  // The last good scene may briefly still be a different shape or rotation.
  if ('error' in request.value || presented?.visual !== request.value.visual) return;
  return renderer?.pickFace(event.clientX,event.clientY);
}
function clickScene(event: MouseEvent) {
  if (canvasOrbit.dragging.value) return;
  if(props.tools && renderer?.editClick(event.clientX,event.clientY,event.ctrlKey||event.metaKey||event.shiftKey))return;
  if (animating.value && hasScene.value && view.value.eyes === undefined && view.value.enter === undefined) {
    const bone = renderer?.pickBone(event.clientX, event.clientY);
    if (bone || props.tools?.animation && !props.tools.animation.playing) emit('selectBone', bone ?? '');
    return;
  }
  const face = hitFace(event);
  if (face || props.face) emit('selectFace',face);
}
function resetScene(event: MouseEvent) {
  if ((props.block && !holding.value) || (animating.value && renderer?.pickBone(event.clientX, event.clientY))) return;
  home();
}
function dragFace(event: DragEvent) {
  if (!props.block || !editing?.source()) return;
  // Recast on drop, including after a zoom, orbit or resize.
  editing.target.value?.drag(event, canvasOrbit.dragging.value ? undefined : hitFace(event));
}
function leaveFace() {
  if (props.block && editing) editing.hover.value = undefined;
}
</script>

<template>
  <section
    class="preview"
    :class="{ standalone, animating, 'entity-stage':entity, 'particle-stage': particle, contrast: particle && playback.state.contrast }"
    :data-preset="particle ? 'particle' : preset"
    :style="{ '--flat': blend, '--fit': imageFit * 100 + '%' }"
  >
    <div class="preview-tools" :class="{ compact, 'player-only': playerOnly }" :style="{ '--active': activeIndex }">
      <LSegmentedControl
        v-if="!entity && source && (!animating || attachment || item)"
        class="switches"
        :label="t('preview.mode')"
        :model-value="scene"
        :options="scenes"
        @update:model-value="selectScene"
      />
      <LTooltip v-else-if="!source && !entity && !playerOnly && !particle" class="tool-group" :text="t('preview.player')">
        <LButton
          variant="subtle" class="l-button--icon" data-tool="third" :label="t('preview.player')"
          :aria-pressed="playerView" @click="preset = playerView ? 'studio' : 'third'"
        ><span class="l-icon" aria-hidden="true" /></LButton>
      </LTooltip>
      <LTooltip v-if="entity && collision" class="tool-group" :text="t('mob.bounds')">
        <LButton icon="vector3" icon-only variant="subtle" class="collision-toggle" :label="t('mob.bounds')"
          :aria-pressed="showBounds" @click="showBounds=!showBounds"/>
      </LTooltip>

      <template v-if="mode === '3D' && !problem">
        <div v-if="!compact && (holding || playerView)" :key="scene" class="tool-group contextual">
          <div v-if="holding" class="tool-row" role="group" :aria-label="t('preview.hand')">
            <LTooltip :text="nextHand">
              <LButton variant="subtle" class="l-button--icon" data-tool="hand" :data-value="slot"
                       :label="handLabel" :aria-description="nextHand" @click="swapHand">
                <span :key="slot" class="l-icon" aria-hidden="true" />
              </LButton>
            </LTooltip>
            <LTooltip v-if="!animating" class="swing" :text="t('preview.swing')">
              <LButton variant="subtle" class="l-button--icon" data-tool="swing" :label="t('preview.swing')" @click="swing">
                <span class="l-icon" aria-hidden="true" />
              </LButton>
            </LTooltip>
          </div>
          <div v-if="playerView" class="tool-row" role="group" :aria-label="t('preview.player')">
            <LTooltip :text="nextWidth">
              <LButton variant="subtle" class="l-button--icon" data-tool="arms" :data-value="arms"
                       :label="widthLabel" :aria-description="nextWidth" @click="swapWidth">
                <span :key="arms" class="l-icon" aria-hidden="true" />
              </LButton>
            </LTooltip>
            <LTooltip :text="t('preview.outer')">
              <LButton variant="subtle" class="l-button--icon" :data-tool="outer ? 'outer' : 'hidden'"
                       :label="t('preview.outer')" :aria-pressed="outer" @click="outer = !outer">
                <span class="l-icon" aria-hidden="true" />
              </LButton>
            </LTooltip>
          </div>
        </div>
      </template>
      <div v-if="particle && !problem" class="tool-group shape-tool">
        <LTooltip :text="t('particlePreview.guide')">
          <LButton icon-only icon="vector3" variant="subtle" class="shape-toggle" :label="t('particlePreview.guide')"
                   :aria-pressed="playback.state.guide" @click="playback.state.guide = !playback.state.guide"/>
        </LTooltip>
      </div>
      <LMenu v-if="compact && !problem" class="tool-group camera" :label="t('preview.tools')"
             :items="compactActions" @select="runCompactAction">
        <template #trigger="{ opened, controls, toggle }">
          <LTooltip :text="t('preview.tools')">
            <LButton variant="subtle" icon-only icon="more" :label="t('preview.tools')" aria-haspopup="menu"
                     :aria-expanded="opened" :aria-controls="controls" @click="toggle" />
          </LTooltip>
        </template>
      </LMenu>
      <div v-else-if="!problem" class="tool-group camera" role="group" :aria-label="t('preview.controls')">
        <LTooltip v-if="mode === '3D' && !fixed" :text="t('preview.grid')">
          <LButton variant="subtle" class="l-button--icon grid-toggle" data-tool="grid" :label="t('preview.grid')"
                   :aria-pressed="showGrid" @click="showGrid = !showGrid">
            <span class="l-icon" aria-hidden="true" />
          </LButton>
        </LTooltip>
        <LTooltip :text="t('preview.zoomOut')">
          <LButton icon="minus" :label="t('preview.zoomOut')" variant="subtle" icon-only @click="scale(-0.2)" />
        </LTooltip>
        <LTooltip :text="t('preview.zoomIn')">
          <LButton icon="plus" :label="t('preview.zoomIn')" variant="subtle" icon-only @click="scale(0.2)" />
        </LTooltip>
        <LTooltip :text="t('preview.reset')">
          <LButton icon="reset" :label="t('preview.reset')" variant="subtle" icon-only @click="home" />
        </LTooltip>
      </div>
    </div>
    <div class="viewport" @wheel.prevent="scale(-$event.deltaY * 0.0014)" @dblclick.self="resetScene">
      <slot/>
      <canvas
        ref="canvas"
        :tabindex="tools ? 0 : undefined"
        @pointerdown="beginPan" @pointermove="movePan" @lostpointercapture="pan=undefined"
        v-show="hasScene"
        :inert="mode === '2D'"
        :aria-label="t(particle ? 'particlePreview.preview' : 'preview.viewport')"
        :data-skin="playerView ? (steve ? (slim ? 'steve-slim' : 'steve-wide') : 'copper') : undefined"
        :data-foil="mode === '3D' && glint ? (reference[foil] ? 'java-' : 'fallback-') + foil : undefined"
        :aria-description="modelId"
        :data-face="highlight?.face"
        :data-selected-bone="animating ? selectedBone : undefined"
        :data-drop-target="highlight?.dragging || undefined"
        :data-drop-faces="highlight?.dragging ? highlight.group.join(' ') : undefined"
        :data-dragging="canvasOrbit.dragging.value || undefined"
        @dragover="dragFace" @dragleave="leaveFace" @drop="dragFace"
        @click="clickScene"
        v-on="canvasOrbit.orbit"
        :style="{ opacity: hasScene ? (view.enter ?? 1) * (1 - imageOpacity) : 0 }"
        @dblclick="resetScene"
        @webglcontextlost.prevent="lost"
        @webglcontextrestored="restored"
      />
      <canvas ref="outgoing" class="outgoing" width="0" height="0" inert aria-hidden="true"
              :style="{ opacity: 1 - (view.enter ?? 1) }" />
      <img
        v-if="png && (mode === '2D' || blend > 0)"
        class="flat"
        :src="png"
        draggable="false"
        :alt="t('preview.icon')"
        :style="{ scale: view.imageZoom, opacity: imageOpacity }"
      />
      <ViewGizmo
        v-if="hasScene && !fixed && blend < 1"
        :view="view"
        :inert="mode === '2D'"
        v-on="gizmoOrbit.orbit"
        @click.capture="gizmoOrbit.ignoreDragClick"
        @align="align"
      />
    </div>
    <PlaybackBar v-if="particle" :player="playback"/>
  </section>
</template>

<style scoped>
.preview {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  isolation: isolate;
  overflow: hidden;
  container-type: size;
  --l-control-h: 30px;
  background: radial-gradient(ellipse at 50% 45%, #34383c 0%, #222428 62%, #1d1e21 100%);
}
[data-theme='light'] .preview:not(.contrast),
[data-theme='dark'] .preview.particle-stage.contrast {
  background: radial-gradient(ellipse at 50% 45%, #fafbfc, #e1e3e6);
}
.viewport {
  position: relative;
  display: grid;
  flex: 1;
  min-height: 0;
  place-items: center;
  overflow: hidden;
}
.viewport::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: var(--flat);
  background: repeating-conic-gradient(var(--l-line) 0 25%, transparent 0 50%) center/26px 26px var(--canvas);
}
canvas {
  display: block;
  position: absolute;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: default;
}
canvas[data-gizmo] { cursor:grab; }
canvas[data-gizmo]:active { cursor:grabbing; }
canvas:focus-visible { outline-offset:-2px; }
canvas[data-dragging] {
  cursor: grabbing;
}
.outgoing {
  pointer-events: none;
}
.flat {
  width: var(--fit);
  height: var(--fit);
  position: absolute;
  object-fit: contain;
  image-rendering: pixelated;
  pointer-events: none;
}
.preview-tools,
.tool-group,
.tool-row {
  display: flex;
  align-items: center;
}
.preview-tools {
  --primary: 40px;
  --primary-icon: 23px;
  --step: 4px;
  --pad: 4px;
  --l-control-h: 32px;
  --secondary-icon: 19px;
  position: absolute;
  inset: 12px 12px auto;
  z-index: 1;
  align-items: flex-start;
  gap: 8px;
  pointer-events: none;
}
.preview-tools > * {
  pointer-events: auto;
}
.switches,
.tool-group {
  padding: var(--pad);
  border-radius: calc(var(--l-control-radius) + var(--pad));
  background: color-mix(in srgb, var(--strip) 94%, transparent);
  box-shadow: 0 0 0 1px var(--l-line), 0 2px 8px #0000000a;
}
.preview-tools .switches {
  --l-segment-gap: var(--step);
  grid-auto-flow: row;
  grid-auto-rows: var(--primary);
  grid-auto-columns: var(--primary);
}
.preview-tools :deep(.l-segmented-option) {
  padding: 0;
  border-radius: var(--l-control-radius);
}
.preview-tools :deep(.l-segmented-indicator) {
  border-radius: var(--l-control-radius);
  translate: 0 calc(var(--l-segment-index) * (100% + var(--step)));
}
.camera {
  margin-inline-start: auto;
  gap: 2px;
}
.contextual {
  flex-direction: column;
  gap: var(--step);
  margin-top: calc(var(--active) * (var(--primary) + var(--step)) + (var(--primary) - var(--l-control-h)) / 2);
}
.contextual:has(.tool-row + .tool-row) {
  margin-top: calc(var(--active) * (var(--primary) + var(--step)) + var(--primary) / 2 - var(--l-control-h) - var(--step) / 2);
}
.player-only .contextual {
  margin-top: 0;
}
.tool-row {
  gap: var(--step);
}
.preview-tools :deep(.l-segmented-option[aria-checked=true]),
.preview-tools .l-button[aria-pressed=true] {
  color: var(--l-accent);
}
.preview-tools :deep(.l-segmented-indicator),
.preview-tools .l-button[aria-pressed=true] {
  background: var(--l-accent-soft);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--l-accent) 30%, transparent);
}
/* Use the editor glyphs in the library's own focusable controls. */
.preview-tools :deep(.l-segmented-option > span),
.preview-tools [data-tool] .l-icon {
  font-size: 0;
  width: var(--secondary-icon);
  height: var(--secondary-icon);
  background: currentColor;
  mask: var(--glyph) center / contain no-repeat;
  transition: scale var(--l-fast) var(--l-ease);
}
.preview-tools :deep(.l-segmented-option > span) {
  width: var(--primary-icon);
  height: var(--primary-icon);
}
.preview-tools :deep(.l-segmented-option:enabled:active > span) {
  scale: .9;
}
.preview-tools :deep([data-value="studio"]) { --glyph: url('./preview-icons/studio.svg'); }
.preview-tools :deep([data-value="first"]) { --glyph: url('./preview-icons/first.svg'); }
.preview-tools :deep([data-value="third"]), [data-tool="third"] { --glyph: url('./preview-icons/third.svg'); }
.preview-tools :deep([data-value="wear"]) { --glyph: url('./preview-icons/wear.svg'); }
.preview-tools :deep([data-value="icon"]) { --glyph: url('./preview-icons/icon.svg'); }
[data-value="main"] { --glyph: url('./preview-icons/main.svg'); }
[data-value="off"] { --glyph: url('./preview-icons/off.svg'); }
[data-value="wide"] { --glyph: url('./preview-icons/wide.svg'); }
[data-value="slim"] { --glyph: url('./preview-icons/slim.svg'); }
[data-tool="swing"] { --glyph: url('./preview-icons/swing.svg'); }
[data-tool="outer"] { --glyph: url('./preview-icons/outer.svg'); }
[data-tool="hidden"] { --glyph: url('./preview-icons/hidden.svg'); }
[data-tool="grid"] { --glyph: url('./preview-icons/grid.svg'); }
.gizmo {
  top: 60px;
  right: 12px;
  opacity: calc(1 - var(--flat));
}
:where(.animating) .preview-tools {
  --primary: 32px;
  --primary-icon: 20px;
  --step: 3px;
  --pad: 3px;
  --l-control-h: 28px;
  --secondary-icon: 17px;
  inset: 8px 8px auto;
  gap: 5px;
}
:where(.animating) .gizmo {
  width: 68px;
  top: 48px;
  right: 8px;
}
@media (prefers-reduced-motion: no-preference) {
  .contextual {
    animation: reveal-tools 170ms var(--l-ease);
  }
  .contextual .tool-row + .tool-row {
    animation: reveal-tools 150ms 40ms var(--l-ease) backwards;
  }
  .contextual [data-value] .l-icon {
    animation: swap-glyph 145ms var(--l-ease);
  }
}
@keyframes reveal-tools {
  from { opacity: 0; translate: -9px 0; }
}
@keyframes swap-glyph {
  from { opacity: .3; scale: .75; }
}
@media (prefers-reduced-motion: reduce) {
  .swing { display: none; }
}
@container (max-width: 520px) or (max-height: 252px) {
  .preview-tools {
    --primary: 34px;
    --primary-icon: 21px;
    --step: 3px;
    --pad: 3px;
    --l-control-h: 28px;
    --secondary-icon: 17px;
    inset: 7px 7px auto;
    gap: 5px;
  }
  .gizmo {
    width: 68px;
    top: 48px;
    right: 7px;
  }
}
@container (max-width: 340px) or (max-height: 204px) {
  .preview-tools {
    --primary: 30px;
    --primary-icon: 19px;
    --step: 2px;
    --pad: 2px;
    --l-control-h: 26px;
    --secondary-icon: 16px;
    inset: 5px 5px auto;
    gap: 4px;
  }
  .gizmo {
    width: 54px;
    top: 40px;
    right: 5px;
  }
}
@container (max-height: 173px) {
  .preview-tools {
    --primary: 26px;
    --step: 1px;
    --l-control-h: 24px;
    inset: 4px 4px auto;
  }
}
/* When even the short rail would clip, keep modes in a row outside the camera. */
@container (max-width: 259px) or (max-height: 146px) {
  .preview-tools {
    --primary: 26px;
    --step: 1px;
    --l-control-h: 24px;
    position: relative;
    inset: auto;
    align-items: center;
    padding: 5px;
    flex-wrap: wrap;
  }
  .preview-tools .switches {
    grid-auto-flow: column;
  }
  .preview-tools :deep(.l-segmented-indicator) {
    translate: calc(var(--l-segment-index) * (100% + var(--step))) 0;
  }
  .preview-tools .tool-group.contextual {
    flex-direction: row;
    margin-top: 0;
  }
  .gizmo {
    top: 4px;
  }
}
@container (max-height:146px) and (min-width:260px) {
  .entity-stage .preview-tools { position:absolute; inset:0 0 auto; }
  .entity-stage .gizmo { top:35px; width:clamp(34px,100cqh - 39px,52px); }
}
@container (max-width: 184px) {
  .preview-tools {
    padding-inline: 1px;
  }
  .preview-tools .switches {
    --step: 0px;
    grid-auto-columns: minmax(0, 1fr);
    width: 100%;
    padding-inline: 0;
  }
  .standalone .viewport:has(.gizmo) {
    overflow: visible;
  }
  .standalone .gizmo {
    top: -34px;
    left: 4px;
    right: auto;
  }
}
</style>
