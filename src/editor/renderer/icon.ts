import { Box3, Group, Mesh, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { failure } from '../../../electron/i18n';
import { unpack, type Appearance } from '../geometry';
import { display, rotation } from './pose';
import { bindSurfaces, type StaticSurface } from './resolve';
import { lighting } from './surface';
import { readPacket } from './packet';

export interface IconScene {
  style: Omit<Appearance, 'slots'>;
  materials: Map<string, StaticSurface>;
  images: Map<string, string>;
}

function createStage(edge: number) {
  const canvas = new OffscreenCanvas(edge, edge);
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  const light = lighting();
  const scene = new Scene();
  const mount = new Group();
  mount.matrixAutoUpdate = false;
  scene.add(mount);
  const camera = new OrthographicCamera();
  return { renderer, canvas, light, scene, mount, camera };
}

// A worker owns at most one tiny drawing buffer. Release even the context and
// shader programs when the browser is idle, not just the per-request textures.
let stage: ReturnType<typeof createStage> | undefined;
let idle: ReturnType<typeof setTimeout>;
function release() {
  if (!stage) return;
  const { renderer, light, canvas } = stage;
  stage = undefined;
  light.dispose();
  renderer.dispose();
  renderer.forceContextLoss();
  canvas.width = canvas.height = 0;
}

function frame(mount: Group, camera: OrthographicCamera, block: boolean) {
  // Keep the inventory orientation, fitting only the visible, indexed geometry.
  // In particular, a thin or offset custom model need not fill a 16-unit cube.
  mount.matrix.copy(block ? display('block', 'inventory', 'right') : rotation(23, -33, 0));
  mount.updateMatrixWorld(true);
  const bounds = new Box3();
  const point = new Vector3();
  mount.traverseVisible((node) => {
    if (!(node instanceof Mesh)) return;
    const { index, attributes } = node.geometry;
    for (let i = 0; i < index.count; i++) {
      bounds.expandByPoint(
        point.fromBufferAttribute(attributes.position, index.getX(i)).applyMatrix4(node.matrixWorld)
      );
    }
  });
  const span = bounds.getSize(new Vector3());
  const half = (Math.max(span.x, span.y) * 16) / 30;
  if (!Number.isFinite(half + span.z) || half <= 0) throw failure('preview.modelSize');
  bounds.getCenter(camera.position);
  camera.position.z = bounds.max.z + half;
  camera.near = 0;
  camera.far = span.z + 2 * half;
  camera.left = camera.bottom = -half;
  camera.right = camera.top = half;
  camera.updateProjectionMatrix();
}

export async function renderIcon(
  packet: Uint8Array,
  spec: IconScene,
  edge: number,
  decode: (url: string) => Promise<ImageBitmap>
) {
  const { style, materials } = spec;
  const block = style.shape === 'block';
  if (block) {
    const hidden = new Set<number>();
    for (const [i,node] of readPacket(packet).layout.nodes.entries()) {
      if (style.visibility?.[node.name] === false || hidden.has(node.parent)) {
        hidden.add(i);
        continue;
      }
      for (const [slot] of node.slots) {
        if (!materials.has(slot) && !materials.has('*')) throw failure('preview.material');
      }
    }
  }
  const images = new Map<string, ImageBitmap>();
  let asset: ReturnType<typeof unpack> | undefined;
  clearTimeout(idle);
  try {
    for (const [file, url] of spec.images) images.set(file, await decode(url));
    if (stage?.renderer.getContext().isContextLost()) release();
    const { renderer, light, scene, mount, camera, canvas } = (stage ??= createStage(edge));
    if (canvas.width !== edge) renderer.setSize(edge, edge, false);
    const slots = bindSurfaces(materials, images);
    asset = unpack(packet, undefined, { ...style, slots }, light);
    asset.configure(false, 0, false);
    mount.add(asset.root);
    frame(mount, camera, block);
    light.update('side', false, 0, 0, false, block);
    renderer.render(scene, camera);
    const gl = renderer.getContext();
    const pixels = new Uint8Array(edge * edge * 4);
    gl.readPixels(0, 0, edge, edge, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.isContextLost() || !pixels.some((v, i) => i % 4 === 3 && v)) throw failure('preview.noSurface');
    return await canvas.convertToBlob();
  } finally {
    asset?.dispose();
    for (const image of images.values()) image.close();
    stage?.renderer.renderLists.dispose();
    idle = setTimeout(release, 5000);
  }
}
