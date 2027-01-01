import {
  DoubleSide,
  FrontSide,
  MeshStandardMaterial,
  NearestFilter,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Vector3,
  type Quaternion,
} from 'three';
import { spriteMinAlpha } from './extrude';
import { foilFragment, foilMaps, foilRect, foilVertex, type Mapping } from './foil';
import type { Reference } from './reference';
import { lightPair, type lights } from './pose';

export type Method = 'opaque' | 'alpha_test' | 'blend' | 'double_sided';
export interface Surface {
  image?: HTMLImageElement | ImageBitmap;
  method: Method;
  dim?: boolean;
  emission?: number;
  ao?: boolean;
}
export function pixelMap(image: HTMLCanvasElement | HTMLImageElement | ImageBitmap) {
  const map = new Texture(image);
  map.colorSpace = SRGBColorSpace;
  map.magFilter = map.minFilter = NearestFilter;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  return map;
}

export function lighting(images: Reference = {}) {
  const foil = foilMaps(images);
  const uniforms = {
    ...foil.uniforms,
    uTerrain: { value: false },
    uKey: { value: new Vector3() },
    uFill: { value: new Vector3() },
    uSkinOpacity: { value: 1 },
    uFlat: { value: 0 },
  };
  let last = '';
  function update(
    mode: keyof typeof lights,
    terrain: boolean,
    ms: number,
    strength: number,
    wear: boolean,
    atlas: boolean
  ) {
    if (last !== mode) {
      [uniforms.uKey.value, uniforms.uFill.value] = lightPair(mode);
      last = mode;
    }
    uniforms.uTerrain.value = terrain;
    foil.update(ms, strength, wear, atlas);
  }
  function followEyes(rotation: Quaternion, amount: number) {
    // The first-person pose uses camera-local light directions.
    const [key, fill] = lightPair('world');
    uniforms.uKey.value.lerp(key.applyQuaternion(rotation), amount);
    uniforms.uFill.value.lerp(fill.applyQuaternion(rotation), amount);
    last = '';
  }
  return { uniforms, update, followEyes, dispose: foil.dispose };
}
type Light = ReturnType<typeof lighting>;
export function surface(map: Texture | null, spec: Surface, light: Light, studio: boolean, kind: Mapping = 'entity') {
  const skin = kind === 'skin';
  const item = kind === 'item';
  const uniforms = {
    ...light.uniforms,
    uFoilRect: { value: foilRect(kind, spec.image) },
    ...(skin ? { uStrength: { value: 0 } } : {}),
  };
  // Nearest RGBA8 samples. Cut between bytes so rounding cannot drop the
  // first occupied texel. Three also uses alphaTest for the shadow pass.
  const skipCut = spec.method === 'opaque' || (kind === 'block' && spec.method === 'blend');
  const cut = item ? (spriteMinAlpha - 0.5) / 255 : skipCut ? 0 : 0.1;
  // The procedural fallback has binary coverage. Keep these overlapping
  // trouser cuffs in the opaque queue instead of sorting them by view depth.
  const transparent = !item && spec.method === 'blend' && !(skin && map?.image instanceof HTMLCanvasElement);
  const side = spec.method === 'double_sided' || skin || (kind === 'block' && spec.method === 'alpha_test') ? DoubleSide : FrontSide;
  const flags = { side, transparent, depthTest: true, depthWrite: true, forceSinglePass: true };
  if (studio) {
    const mat = new MeshStandardMaterial({
      ...flags,
      map,
      emissiveMap: map,
      color: map ? 0xffffff : 0x9ba5ad,
      roughness: 0.85,
      metalness: 0,
      alphaTest: cut,
    });
    if (kind === 'block' && map) {
      // Studio fill is a visual aid, not a simulation of voxel light propagation.
      const fill = Math.max(spec.dim === false ? 1 : 0, spec.emission ?? 0, spec.ao === false ? .16 : 0);
      mat.emissive.setScalar(fill);
      mat.color.setScalar(1 - fill);
    }
    if (item) mat.customProgramCacheKey = () => 'extruded-item';
    if (kind === 'block') mat.customProgramCacheKey = () => 'studio-block';
    // Preserve Three's PCF shadow, depth and alpha-test paths. Foil is added
    // once in display space, after lighting, before alpha premultiplication.
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      if (item) {
        // The opaque variant writes 1. Only the flattening pass needs source alpha.
        shader.fragmentShader = 'uniform float uFlat;\n' + shader.fragmentShader.replace(
          '#include <alphatest_fragment>',
          '#include <alphatest_fragment>\n diffuseColor.a=mix(1.,diffuseColor.a,uFlat);'
        );
      }
      if (kind === 'block') {
        // Combine each nonnegative light contribution before mixing sources.
        // Reassociating the three terms can flip an RGBA8 channel on a static face.
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `vec3 direct = max(reflectedLight.directDiffuse + reflectedLight.directSpecular, vec3(0.));
           vec3 indirect = max(reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular, vec3(0.));
           outgoingLight = direct + indirect + totalEmissiveRadiance;
           #include <opaque_fragment>`
        );
      }
      shader.vertexShader =
        foilVertex + shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vFoil=foilUV(uv);');
      shader.fragmentShader =
        foilFragment +
        shader.fragmentShader.replace(
          '#include <colorspace_fragment>',
          '#include <colorspace_fragment>\n gl_FragColor=foil(gl_FragColor);'
        );
    };
    return mat;
  }
  return new ShaderMaterial({
    ...flags,
    toneMapped: false,
    uniforms: {
      ...uniforms,
      uMap: { value: map },
      uTextured: { value: !!map },
      uCut: { value: cut },
      uDim: { value: spec.dim !== false },
    },
    vertexShader:
      foilVertex +
      `
      // The MSAA pixel centre can lie outside a covered cube face. Interpolate
      // inside the face so the transparent hat never samples adjacent hair.
      centroid varying vec2 texel;
      varying vec3 axis;
      void main(){
        texel=uv;
        vFoil=foilUV(uv);
        axis=normalize((vec4(normalMatrix*normal,0.)*viewMatrix).xyz);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:
      foilFragment +
      `
      centroid varying vec2 texel;
      varying vec3 axis;
      uniform sampler2D uMap;
      uniform bool uTextured,uTerrain,uDim;
      uniform vec3 uKey,uFill;
      ${skin ? 'uniform float uSkinOpacity;' : ''}
      ${item ? 'uniform float uFlat;' : ''}
      uniform float uCut;
      void main(){
        vec4 base=uTextured?sRGBTransferOETF(texture2D(uMap,texel)):vec4(.61,.65,.68,1.);
        if(base.a<uCut) discard;
        ${item ? 'base.a=mix(1.,base.a,uFlat);' : transparent ? '' : 'base.a=1.;'}
        ${skin ? `
        // Avoid seeing the opposite face through the head during the approach.
        if(uSkinOpacity < 1. && (!gl_FrontFacing || uSkinOpacity <= 0.)) discard;
        base.a *= uSkinOpacity;` : ''}
        vec3 n=gl_FrontFacing?axis:-axis;
        float diffuse=min(1.,.4+.6*(max(dot(n,uKey),0.)+max(dot(n,uFill),0.)));
        if (uTerrain) {
          vec3 a=abs(n);
          diffuse=a.y>=max(a.x,a.z)?(n.y>0.?1.:.5):(a.x>a.z?.6:.8);
        }
        if (uDim) base.rgb*=${item ? 'mix(diffuse, 1., uFlat)' : 'diffuse'};
        gl_FragColor=foil(base);
      }
    `,
  });
}
