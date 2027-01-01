import { DataTexture, LinearFilter, NoColorSpace, RepeatWrapping, Texture, Vector2, Vector4 } from 'three';
import { atlasRect } from './atlas';
import type { Reference } from './reference';

// This original, subdued fallback is only used when a local texture is
// unavailable. Its slanted fibres and highlights have different RGB ranges
// for cloth and items, with no global colour tint in the shader.
function fallback(armor: boolean) {
  const side = 128;
  const data = new Uint8ClampedArray(side * side * 4);
  const streak = (t: number, power: number) => ((1 + Math.cos(t)) * 0.5) ** power;
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const u = (x * Math.PI * 2) / side;
      const v = (y * Math.PI * 2) / side;
      const strand = 0.1 * Math.sin(23 * u + v) + 0.05 * Math.sin(35 * v + 7 * u);
      const broad = streak(2 * u + 4 * v + 0.15 * Math.sin(4 * u - v) + strand, 5);
      const sheen = streak(6 * u + 0.24 * Math.sin(2 * v), 11);
      const grain = streak(51 * u + 3 * Math.sin(3 * v), 6) * 0.15 + streak(9 * u + 18 * v, 6) * 0.18;
      const t = Math.min(1, 0.55 * broad + 0.38 * sheen + grain);
      const rgb = armor
        ? [4 + 98 * t ** 1.25, 2 + 42 * t ** 1.6, 14 + 155 * t]
        : [56 + 108 * t, 24 + 56 * t, 92 + 163 * t];
      data.set([...rgb, 255], 4 * (y * side + x));
    }
  return new DataTexture(new Uint8Array(data.buffer), side, side);
}

function pattern(image: HTMLImageElement | undefined, armor: boolean) {
  const texture = image ? new Texture(image) : fallback(armor);
  // Java uses RGBA8_UNORM with a top-left origin. These channels are
  // coefficients, not an sRGB albedo. Filter them before applying strength.
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function glintPhase(ms: number, speed = 0.5, out = new Vector2()) {
  const step = Math.trunc(ms * 8 * speed);
  return out.set(-(step % 110000) / 110000, (step % 30000) / 30000);
}
export const glintRotation = new Vector2(Math.cos(Math.PI / 18), Math.sin(Math.PI / 18));
export type Mapping = 'item' | 'block' | 'entity' | 'skin';

export function foilRect(kind: Mapping, image?: HTMLImageElement | ImageBitmap) {
  if (kind === 'skin' || kind === 'entity') return new Vector4(0, 0, 1, 1);
  return new Vector4(...atlasRect(kind === 'block', image?.width || 16, image?.height || 16));
}

export function foilMaps(images: Reference) {
  const item = pattern(images.item, false);
  const armor = pattern(images.armor, true);
  const uniforms = {
    uPattern: { value: item },
    uPhase: { value: new Vector2() },
    uTurn: { value: glintRotation },
    uStrength: { value: 0 },
    uFoilScale: { value: 0 },
  };
  function update(ms: number, strength: number, wear: boolean, atlas: boolean) {
    glintPhase(ms, 0.5, uniforms.uPhase.value);
    uniforms.uPattern.value = wear ? armor : item;
    uniforms.uStrength.value = strength;
    uniforms.uFoilScale.value = wear ? 0.16 : atlas ? 8 : 0.5;
  }
  return {
    uniforms,
    update,
    dispose() {
      item.dispose();
      armor.dispose();
    },
  };
}

// Retain continuous UVs through perspective interpolation. The sampler wraps
// across boundaries, including negative offsets on the first animation axis.
export const foilVertex = `
  uniform vec2 uPhase, uTurn;
  uniform vec4 uFoilRect;
  uniform float uFoilScale;
  varying vec2 vFoil;
  vec2 foilUV(vec2 st) {
    vec2 local = vec2(st.x, 1. - st.y);
    vec2 p = (uFoilRect.xy + local * uFoilRect.zw) * uFoilScale;
    return mat2(uTurn, -uTurn.y, uTurn.x) * p + uPhase;
  }
`;
export const foilFragment = `
  uniform sampler2D uPattern;
  uniform float uStrength;
  varying vec2 vFoil;
  vec4 foil(vec4 base) {
    if (uStrength <= 0.) return base;
    vec3 amount = texture2D(uPattern, vFoil).rgb * uStrength;
    return vec4(base.rgb + amount * amount, max(base.a, uStrength));
  }
`;
