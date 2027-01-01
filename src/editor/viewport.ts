import { failure } from '../../electron/i18n';
import type { Pose } from '../../electron/platforms/bedrock/animation';
import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  WebGLRenderer,
} from 'three';
import { imageFit, smooth, type View } from './previewCamera';
import { previewGrid } from './previewGrid';
import { billboards, type ParticleFrame } from './particles/billboards';
import { faceSelection } from './blocks/faceSelection';
import type { FaceHighlight } from './blocks/faceEditing';

import { unpack, type Appearance } from './geometry';
import { lighting, pixelMap, surface } from './renderer/surface';
import { attachGear, framing, mount } from './renderer/mounts';
import { approachEyes, itemMotion } from './renderer/cameraMotion';
import { editorSkin, type Limb } from './renderer/skin';
import { player } from './renderer/player';
import { bindPose, boneList, boneSelection } from './renderer/animation';
import type { Presentation } from './renderer/pose';
import type { Reference } from './renderer/reference';
import { editingStage } from './voxel/stage';
import type { Stage } from './voxel/editor';

const defaults: Presentation = { preset: 'studio', glint: false, time: 0 };
export type CollisionBox = { width:number; height:number };

export function viewport(canvas: HTMLCanvasElement, draw: () => void, images: Reference = {}) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!gl) throw failure('preview.webgl');
  const renderer = new WebGLRenderer({ canvas, context: gl, antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new Scene();
  const perspective = new PerspectiveCamera();
  const orthographic = new OrthographicCamera();
  const grid = previewGrid(scene);
  const key = new DirectionalLight(0xfff6e8, 2.7);
  key.position.set(-2, 7, 3.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2, right: 2, bottom: -2, top: 2, near: 0.1, far: 20 });
  key.shadow.normalBias = 0.008;
  key.shadow.radius = 4;
  const rim = new DirectionalLight(0xd5e7ff, 1.65);
  rim.position.set(4, 2, -5);
  const floor = new Mesh(new PlaneGeometry(12, 12), new ShadowMaterial({ opacity: 0.23, depthWrite: false }));
  floor.renderOrder = -1;
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const subject = new Group();
  let bounds: LineSegments<EdgesGeometry, LineBasicMaterial> | undefined;
  function showBounds(box?: CollisionBox) {
    if (bounds) bounds.visible = !!box;
    if (!box) return;
    if (!bounds) {
      const cube = new BoxGeometry(1, 1, 1);
      bounds = new LineSegments(new EdgesGeometry(cube), new LineBasicMaterial({
        color: 0x28cbff, transparent:true, opacity:.94, depthTest:false, depthWrite:false,
      }));
      cube.dispose();
      bounds.renderOrder = 100;
      scene.add(bounds);
    }
    // Native collision dimensions are in blocks, geometry in sixteenths.
    // Anchor at the actor origin, independently of animated bones or mesh extrema.
    const step = current?.frame.step ?? 1 / 16;
    if (current) bounds.position.setFromMatrixPosition(current.frame.fit);
    else bounds.position.set(0, -1, 0);
    bounds.position.y += box.height * 8 * step;
    bounds.scale.set(box.width, box.height, box.width).multiplyScalar(16 * step);
  }
  const mounted = new Matrix4();
  const motion = itemMotion();
  subject.matrixAutoUpdate = false;
  scene.add(subject, floor, key, rim, new AmbientLight(new Color('#f2f4ff'), 1.65));
  const light = lighting(images);
  function load(data: Uint8Array, image?: HTMLImageElement, style: Appearance = {}) {
    const asset = unpack(data, image, style, light, renderer.capabilities.maxVertexUniforms);
    try {
      return { asset, frame: framing(asset) };
    } catch (error) {
      asset.dispose();
      throw error;
    }
  }
  type Entry = ReturnType<typeof load>;
  const pool = new Map<string, Entry>();
  let total = 0,
    hits = 0,
    current: Entry | undefined;
  let rig: ReturnType<typeof player> | undefined;
  let transparentSkin = false;
  let skinMap: ReturnType<typeof pixelMap> | undefined;
  let gear: ReturnType<typeof attachGear> | undefined;
  let last: Presentation | undefined, slot: Limb | undefined;
  let rigOptions: Pick<Presentation, 'skin' | 'slim'> | undefined;
  let skeleton: ReturnType<typeof bindPose> | undefined;
  let selection: ReturnType<typeof boneSelection> | undefined;
  function unbind() {
    selection?.highlight();
    skeleton?.detach();
    skeleton = undefined;
  }
  function resetPose() {
    unbind();
    gear?.detach();
    gear = undefined;
    rig?.root.removeFromParent();
    scene.add(subject);
    if (current) subject.add(current.asset.root);
    last = undefined;
  }
  function releasePlayer() {
    rig?.dispose();
    rig = undefined;
    skinMap?.dispose();
    skinMap = undefined;
    rigOptions = undefined;
  }
  function select(options: Presentation) {
    if (
      last &&
      last.preset === options.preset &&
      last.hand === options.hand &&
      last.slim === options.slim &&
      last.skin === options.skin &&
      last.swing === options.swing &&
      last.outer === options.outer
    )
      return;
    const { preset, slim = false, skin } = options;
    const playerView = preset === 'third' || preset === 'wear';
    resetPose();
    if (!playerView) releasePlayer();
    else {
      if (!rig || rigOptions?.skin !== skin || rigOptions?.slim !== slim) {
        releasePlayer();
        const steve = slim ? images.slim : images.wide;
        skinMap = pixelMap(skin ?? steve ?? editorSkin(slim));
        rig = player(slim, surface(skinMap, { method: 'blend' }, light, false, 'skin'));
        transparentSkin = rig.material.transparent;
        rigOptions = { skin, slim };
      }
      scene.add(rig.root);
      if (preset === 'wear' && current) gear = attachGear(current.asset, rig, slot);
    }
    mount(subject, current?.asset, current?.frame, rig, options);
    mounted.copy(subject.matrix);
    last = { ...options };
    renderer.shadowMap.needsUpdate = preset === 'studio';
  }
  let activeCamera: PerspectiveCamera | OrthographicCamera | undefined;
  let editor:ReturnType<typeof editingStage>|undefined;
  let editImage:HTMLImageElement|undefined;
  let highlighter: ReturnType<typeof faceSelection> | undefined;
  let sprites: ReturnType<typeof billboards> | undefined;
  function render(view: View, showGrid: boolean, options: Presentation = defaults, face?: FaceHighlight,
      motionPose?: Pose, selectedBone?: string, particles?: ParticleFrame, collision?: CollisionBox, tools?:Stage) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const { eyes } = view;
    // The arm, its grip and the player stay in the same scene for the whole flight.
    const pose: Presentation = eyes === undefined ? options : { ...options, preset: 'third' };
    const { preset, glint, time } = pose;
    const studio = preset === 'studio' && !particles,
      inventory = preset === 'inventory',
      first = preset === 'first';
    const playerView = preset === 'third' || preset === 'wear';
    if (!w || !h || gl!.isContextLost()) return;
    if (!tools && editor) {editor.dispose();editor=undefined;}
    if (tools) {
      editor??=editingStage(canvas,scene,draw);
      if(tools.model)editor.setImage(editImage);
    }
    const model=tools&&editor?.prepare(tools);
    if(model?.changed)renderer.shadowMap.needsUpdate=true;
    select(pose);
    showBounds(studio ? collision : undefined);
    subject.matrix.copy(mounted);
    const asset = current?.asset;
    if (motionPose) {
      skeleton ??= bindPose(asset, rig);
      if (skeleton.apply(motionPose) && studio) renderer.shadowMap.needsUpdate = true;
      if (!tools && selectedBone) selection ??= boneSelection();
      selection?.highlight(!tools && selectedBone ? skeleton.nodes.get(selectedBone) : undefined);
    } else if (skeleton) {
      unbind();
      renderer.shadowMap.needsUpdate = studio;
    }
    const aspect = w / h,
      ratio = Math.min(window.devicePixelRatio, tools?1.5:2);
    if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
    }
    const front = smooth(0, .76, view.blend);
    const flat = asset?.sprite ? front : 0;
    const terrain = preset === 'world' && asset?.shape === 'block';
    const mode = inventory ? (asset?.shape === 'block' ? 'side' : 'front') : playerView ? 'entity' : 'world';
    const wear = preset === 'wear';
    const atlas = !!asset?.sprite || asset?.shape === 'block';
    light.update(mode, terrain, time, glint && !terrain ? 0.75 * (1 - flat) : 0, wear, atlas);
    light.uniforms.uFlat.value = flat;
    asset?.configure(studio, flat, wear, tools?.wire);
    if (rig && 'wireframe' in rig.material) rig.material.wireframe=!!tools?.wire && !asset;
    renderer.shadowMap.enabled = studio && !model;
    key.castShadow = studio && !model;
    floor.position.y = model ? model.origin.y : particles ? 0 : playerView || terrain ? -1.02 : (current?.frame.base ?? -1);
    const radius =
      playerView || asset?.sprite
        ? 0
        : terrain
          ? Math.max(1.73, current!.frame.worldRadius)
          : (current?.frame.radius ?? 0);
    const emptyRadius = !asset && collision ? Math.hypot(collision.width / Math.SQRT2, Math.max(1,collision.height-1)) : 0;
    const room = Math.max(radius * 1.22, emptyRadius * 1.15, MathUtils.lerp(1.95, 1.6, smooth(220, 350, Math.min(w, h))));
    let halfHeight = ((inventory ? 0.735 : room) * Math.max(1, 1 / aspect)) / view.zoom;
    if (editor && skeleton && tools?.bone && !first && eyes===undefined)
      halfHeight /= editor.frameJoint(skeleton.nodes.get(tools.bone));
    // First-person framing starts in camera space, 0.72 units in front of the eye.
    const firstTan = Math.tan(35 * Math.PI / 180) * Math.max(1, 2.15 / aspect) / view.zoom;
    if (first) halfHeight = .72 * firstTan;
    if (asset?.sprite && flat) {
      const fit = Math.min(w / asset.sprite.width, h / asset.sprite.height) * imageFit * view.imageZoom;
      halfHeight = MathUtils.lerp(halfHeight, (h * current!.frame.step) / (2 * fit), flat);
    } else if (front) {
      halfHeight = MathUtils.lerp(halfHeight, Math.max(1, 1 / aspect) / (imageFit * view.imageZoom), front);
    }
    const ortho = inventory ? 1 : view.ortho;
    const camera = ortho === 1 && eyes === undefined ? orthographic : perspective;
    const distance = camera === orthographic ? 8 : 5.4 / Math.max(0.002, 1 - ortho);
    if (eyes !== undefined && current) {
      perspective.aspect = aspect;
      approachEyes(perspective, view, eyes, distance, halfHeight, firstTan);
      const grasp = smooth(.31, .76, eyes);
      const lower = .43 * (1 - smooth(.60, .98, eyes));
      mount(motion.destination, asset, current.frame, undefined, { ...options, preset: 'first' }, lower);
      motion.destination.matrix.premultiply(camera.matrixWorld);
      motion.move(subject, current.frame.fit, motion.destination.matrix, grasp);
      light.followEyes(camera.quaternion, grasp);
    } else {
      if (front && current && (first || preset === 'third')) {
        motion.move(subject, current.frame.fit, current.frame.fit, front);
      }
      if (camera === orthographic) {
        const x = halfHeight * aspect;
        Object.assign(camera, { left: -x, right: x, top: halfHeight, bottom: -halfHeight });
      } else {
        perspective.aspect = aspect;
        const depth = first ? MathUtils.lerp(.72, distance, front) : distance;
        perspective.fov = 2 * MathUtils.radToDeg(Math.atan(halfHeight / depth));
      }
      camera.near = first ? .05 : Math.max(0.03, distance - 45);
      camera.far = first && !front ? 64 : distance + 90;
      camera.rotation.set(inventory || first ? 0 : -view.pitch, inventory || first ? 0 : view.yaw, 0, 'YXZ');
      camera.position.set(0, 0, first ? distance * front : distance).applyQuaternion(camera.quaternion);
      if (particles) camera.position.y += .48;
      if (wear) camera.position.y += .22 * front;
    }
    if (rig) {
      const fade = eyes === undefined ? (wear ? 0 : front) : smooth(.48, .71, eyes);
      light.uniforms.uSkinOpacity.value = 1 - fade;
      rig.material.transparent = transparentSkin || fade > 0;
    }
    if(editor && !first && eyes===undefined)camera.position.add(editor.pan);
    camera.updateProjectionMatrix();
    const elevation =
      camera === orthographic ? Math.sin(view.pitch) : (camera.position.y - floor.position.y) / distance;
    grid.update(
      eyes === undefined ? view : { ...view, blend: eyes },
      floor.position.y,
      model?.unit ?? (particles ? .25 : playerView ? 1 / 16 : terrain ? 1 / 8 : (current?.frame.step ?? 1 / 16)),
      ratio,
      showGrid && !first && !inventory,
      elevation, model?.origin
    );
    floor.material.opacity = 0.27 * smooth(0.015, 0.2, elevation) * (1 - flat);
    floor.visible = studio && !model && floor.material.opacity > 0;
    activeCamera = camera;
    if (face) highlighter ??= faceSelection();
    highlighter?.highlight(asset?.root, studio ? face : undefined);
    const limited = particles && (sprites ??= billboards(scene)).update(particles, camera);
    editor?.update(camera,skeleton?.nodes);
    renderer.render(scene, camera);
    return limited;
  }
  function deselect() {
    editor?.cancel();
    sprites?.dispose();
    sprites = undefined;
    highlighter?.highlight();
    activeCamera = undefined;
    resetPose();
    subject.clear();
    if (current && !Array.from(pool.values()).includes(current)) current.asset.dispose();
    current = undefined;
  }
  function clear() {
    deselect();
    releasePlayer();
    for (const entry of pool.values()) entry.asset.dispose();
    pool.clear();
    total = 0;
    renderer.clear();
  }
  function activate(next: Entry, wearSlot?: Limb) {
    deselect();
    slot = wearSlot;
    current = next;
    subject.add(current.asset.root);
    renderer.shadowMap.needsUpdate = true;
    draw();
  }
  function reuse(cacheKey: string, wearSlot?: Limb) {
    const entry = pool.get(cacheKey);
    if (!entry) return false;
    if (current !== entry || slot !== wearSlot) activate(entry, wearSlot);
    pool.delete(cacheKey);
    pool.set(cacheKey, entry);
    hits++;
    return true;
  }
  function set(data: Uint8Array, image?: HTMLImageElement, style: Appearance = {}, cacheKey?: string, wearSlot?: Limb) {
    if (cacheKey && reuse(cacheKey, wearSlot)) return;
    const entry = load(data, image, style);
    activate(entry, wearSlot);
    if (cacheKey && entry.asset.bytes <= 48 * 1024 * 1024) {
      pool.set(cacheKey, entry);
      total += entry.asset.bytes;
      while (pool.size > 6 || total > 48 * 1024 * 1024) {
        const key = pool.keys().next().value!;
        const oldest = pool.get(key)!;
        pool.delete(key);
        total -= oldest.asset.bytes;
        oldest.asset.dispose();
      }
    }
  }
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  function restored() {
    renderer.shadowMap.needsUpdate = true;
    draw();
  }
  canvas.addEventListener('webglcontextrestored', restored);
  return {
    set,
    reuse,
    editImage(image?:HTMLImageElement) {editImage=image;},
    pan(dx:number,dy:number) {editor?.move(dx,dy);},
    resetEditor() {editor?.reset();},
    cancelEdit() {editor?.cancel();},
    editClick(x:number,y:number,extend:boolean) {return editor?.click(x,y,extend);},
    hide() { deselect(); renderer.clear(); },
    clear,
    render,
    renderParticles(view: View, grid: boolean, particles: ParticleFrame) {
      return render(view, grid, defaults, undefined, undefined, undefined, particles);
    },
    bones: () => boneList(current?.asset),
    pickBone(x: number, y: number) {
      if (!activeCamera || !skeleton) return;
      selection ??= boneSelection();
      return selection.pick(canvas, activeCamera, skeleton.meshes, x, y);
    },
    pickFace(x: number, y: number) {
      if (!activeCamera || current?.asset.shape !== 'block') return;
      highlighter ??= faceSelection();
      return highlighter.pick(canvas,activeCamera,current.asset.root,x,y);
    },
    stats: () => ({ hits, retained: pool.size, bytes: total, matched: gear?.matched, ...renderer.info.memory }),
    dispose() {
      observer.disconnect();
      canvas.removeEventListener('webglcontextrestored', restored);
      clear();
      editor?.dispose();
      highlighter?.dispose();
      selection?.dispose();
      bounds?.material.dispose();
      bounds?.geometry.dispose();
      light.dispose();
      grid.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      key.shadow.dispose();
      renderer.dispose();
      if(!gl.isContextLost())renderer.forceContextLoss();
    },
  };
}
