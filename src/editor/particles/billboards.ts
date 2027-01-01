import {
  AdditiveBlending, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, InstancedBufferGeometry,
  InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, NormalBlending, ShaderMaterial,
  BufferGeometry, LineBasicMaterial, LineSegments, Vector3, type Camera, type Scene, type Texture,
} from 'three';
import { GUIDE_FLOATS, type Guide } from './sim/guide';
import { pixelMap } from '../renderer/surface';
import { MAX_PARTICLES, type Particle } from './sim';

export interface ParticleFrame {
  particles: readonly Particle[];
  guide?: Guide;
  light?: boolean;
  image?: HTMLImageElement;
  facing: string;
  material: string;
}

const modes = ['rotate_xyz', 'lookat_xyz', 'rotate_y', 'lookat_y', 'lookat_direction',
  'direction_x', 'direction_y', 'direction_z', 'emitter_transform_xy', 'emitter_transform_xz', 'emitter_transform_yz'];

// One indexed quad per instance. Local emitter space is stationary in the preview.
const vertexShader = `
  attribute vec3 center, extent, direction;
  attribute vec4 tile, tint;
  uniform int mode;
  varying vec2 tex;
  varying vec4 color;
  vec3 unit(vec3 a, vec3 fallback) {
    return dot(a,a) < 0.00000001 ? fallback : normalize(a);
  }
  void main() {
    vec3 x = vec3(1.,0.,0.), y = vec3(0.,1.,0.), z = vec3(0.,0.,1.);
    vec3 right = vec3(viewMatrix[0].x,viewMatrix[1].x,viewMatrix[2].x);
    vec3 up = vec3(viewMatrix[0].y,viewMatrix[1].y,viewMatrix[2].y);
    vec3 n = mode == 2 || isOrthographic ? cross(right,up) : unit(cameraPosition-center, z);
    vec3 dir = unit(direction, y);
    if (mode == 1) {
      right = unit(cross(up,n),right);
      up = cross(n,right);
    } else if (mode == 2 || mode == 3) {
      right = unit(cross(y,n),right);
      up = y;
    } else if (mode == 4 || mode == 6) {
      right = unit(cross(dir,mode == 4 ? n : abs(dir.z)<.99 ? z : y),right);
      up = dir;
    } else if (mode == 5) {
      right = dir;
      up = unit(cross(abs(dir.z)<.99 ? z : y,dir),up);
    } else if (mode == 7) {
      right = unit(cross(abs(dir.y)<.99 ? y : z,dir),right);
      up = cross(dir,right);
    } else if (mode >= 8) {
      right = mode == 10 ? z : x;
      up = mode == 9 ? -z : y;
    }
    float c = cos(extent.z), s = sin(extent.z);
    vec2 delta = mat2(c, s, -s, c) * (position.xy * extent.xy);
    gl_Position = projectionMatrix * viewMatrix * vec4(center + right*delta.x + up*delta.y,1.);
    tex = tile.xy + tile.zw * vec2(position.x*.5+.5, .5-position.y*.5);
    tex.y = 1.-tex.y;
    color = tint;
  }
`;
const fragmentShader = `
  uniform sampler2D sprite;
  uniform bool textured;
  uniform int cut;
  varying vec2 tex;
  varying vec4 color;
  void main(){
    vec4 sampleColor = textured ? texture2D(sprite, tex) : vec4(1.);
    if (cut == 1 && sampleColor.a * color.a <= 0.) discard;
    gl_FragColor = sampleColor;
    #include <colorspace_fragment>
    gl_FragColor *= color;
    if (cut != 0) gl_FragColor.a = 1.;
  }
`;

export function billboards(scene: Scene) {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0],3));
  geometry.setIndex([0,1,2,0,2,3]);
  const stride = 17;
  const data = new Float32Array(MAX_PARTICLES * stride);
  const buffer = new InstancedInterleavedBuffer(data,stride).setUsage(DynamicDrawUsage);
  for (const [name, count, offset] of [['center',3,0],['extent',3,3],['direction',3,6],['tile',4,9],['tint',4,13]] as const) {
    geometry.setAttribute(name,new InterleavedBufferAttribute(buffer,count,offset));
  }
  const uniforms = { mode: { value: 0 }, cut: { value: 0 }, textured: { value: false }, sprite: { value: null as Texture | null } };
  const shader = new ShaderMaterial({ vertexShader, fragmentShader, uniforms,
    transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true });
  const mesh = new Mesh(geometry,shader);
  mesh.frustumCulled = false;
  scene.add(mesh);
  // A single dynamic line buffer per particle viewport. A static guide never
  // re-uploads on playback, camera moves or a visibility toggle.
  const lines = new BufferGeometry();
  const vertices = new Float32BufferAttribute(new Float32Array(GUIDE_FLOATS),3).setUsage(DynamicDrawUsage);
  lines.setAttribute('position',vertices);
  const pen = new LineBasicMaterial({ transparent:true, opacity:.76, depthWrite:false, toneMapped:false });
  const guide = new LineSegments(lines,pen);
  guide.frustumCulled = false;
  guide.renderOrder = 1;
  guide.visible = false;
  scene.add(guide);
  let last: Guide | undefined, revision = -1;
  function updateGuide(shape: Guide | undefined, light = false) {
    guide.visible = !!shape?.used;
    if (!shape?.used) return;
    pen.color.setHex(light ? 0x007a8c : 0x6de3e3);
    if (shape === last && revision === shape.revision) return;
    last = shape;
    revision = shape.revision;
    vertices.array.set(shape.values.subarray(0,shape.used));
    vertices.clearUpdateRanges();
    vertices.addUpdateRange(0,shape.used);
    vertices.needsUpdate = true;
    lines.setDrawRange(0,shape.used/3);
  }
  const depth = new Vector3();
  const sorted: Particle[] = [];
  function update(frame: ParticleFrame, camera: Camera) {
    updateGuide(frame.guide,frame.light);
    const { image, material, particles } = frame;
    const map = uniforms.sprite.value;
    if (map?.image !== image) {
      map?.dispose();
      uniforms.sprite.value = image ? pixelMap(image) : null;
      uniforms.textured.value = !!image;
    }
    uniforms.mode.value = modes.indexOf(frame.facing);
    const cut = material === 'particles_alpha' ? 1 : material === 'particles_opaque' ? 2 : 0;
    uniforms.cut.value = cut;
    shader.depthWrite = !!cut;
    shader.blending = material === 'particles_add' ? AdditiveBlending : NormalBlending;
    let ordered = particles;
    if (material === 'particles_blend') {
      camera.getWorldDirection(depth);
      sorted.length = particles.length;
      for (let i = 0; i < particles.length; i++) sorted[i] = particles[i];
      sorted.sort((a,b) => depth.x*(b.x-a.x) + depth.y*(b.y-a.y) + depth.z*(b.z-a.z));
      ordered = sorted;
    }
    // Bound transparent overdraw separately from simulation cost. A large size
    // expression or a very close camera can otherwise fill the screen 4096 times.
    const limit = Math.min(MAX_PARTICLES,ordered.length);
    camera.getWorldDirection(depth);
    const projection = camera.projectionMatrix.elements;
    const perspective = projection[15] === 0;
    const scale = projection[0] * projection[5];
    let coverage = 0;
    let k = 0;
    for (let i = 0; i < limit; i++) {
      const p = ordered[i];
      const d = perspective ? Math.max(.01,depth.x*(p.x-camera.position.x)
        + depth.y*(p.y-camera.position.y) + depth.z*(p.z-camera.position.z)) : 1;
      coverage += Math.min(1, Math.abs(p.width*p.height)*scale/(d*d));
      if (coverage > 32) break;
      data[k++] = p.x; data[k++] = p.y; data[k++] = p.z;
      data[k++] = p.width; data[k++] = p.height; data[k++] = p.rotation;
      data[k++] = p.dx; data[k++] = p.dy; data[k++] = p.dz;
      data[k++] = p.u; data[k++] = p.v; data[k++] = p.du; data[k++] = p.dv;
      data[k++] = p.r; data[k++] = p.g; data[k++] = p.b; data[k++] = p.a;
    }
    sorted.length = 0;
    geometry.instanceCount = k / stride;
    mesh.visible = !!k;
    buffer.clearUpdateRanges();
    if (k) { buffer.addUpdateRange(0,k); buffer.needsUpdate = true; }
    return geometry.instanceCount < particles.length;
  }
  function dispose() {
    guide.removeFromParent();
    lines.dispose();
    pen.dispose();
    last = undefined;
    mesh.removeFromParent();
    uniforms.sprite.value?.dispose();
    geometry.dispose();
    shader.dispose();
  }
  return { update, dispose };
}
