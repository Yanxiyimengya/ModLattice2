import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { pngSize } from '../../../texture';
import { containers, potions } from './presets';

// Java 26.3 MobEffects, keyed by the corresponding Bedrock potion names.
// A single effect keeps its RGB at every duration and amplifier.
const effects: Record<string, number> = {
  nightvision:0xc2ff66, invisibility:0xf6f6f6, leaping:0xfdff84, fire_resistance:0xff9900,
  swiftness:0x33ebff, slowness:0x8bafe0, resistance:0x9146f0, water_breathing:0x98dac0,
  healing:0xf82423, harming:0xa9656a, poison:0x87a363, regeneration:0xcd5cab,
  strength:0xffc700, weakness:0x484d48, slow_falling:0xf3cfb9, wind_charged:0xbdc9ff,
  weaving:0x78695a, oozing:0x99ffa3, infested:0x8c9b8c,
};

export function potionColor(name: string, fallback: number) {
  const effect = name.replace(/^(long|strong)_/, '');
  if (effect !== 'turtle_master') return effects[effect] ?? (fallback & 0xffffff);
  // Potions + PotionContents.getColorOptional: only the visible effects count.
  // Integer channel means are weighted by effect level (amplifier + 1).
  const [slow, resistance] = name === 'strong_turtle_master' ? [6,4] : [4,3];
  return [16,8,0].reduce((rgb, shift) => {
    const sum = (effects.slowness >> shift & 255) * slow + (effects.resistance >> shift & 255) * resistance;
    return rgb * 256 + Math.floor(sum / (slow + resistance));
  }, 0);
}

export const potionSize = 16;
const slot = 'gui/sprites/container/slot/potion';
const nameOf = (id: string) => id.split(':').at(-1)!;
export const potionFile = (id: string) => id.replaceAll(':','-') + '.png';
export const potionIds = [...potions, ...containers, 'empty'];

// Keep the cached game sprites intact. Trim only transparent outer rows and
// columns for display, leaving the browser to scale the result uniformly.
export function trimPotionSprite(bytes: Buffer) {
  const {width, height, data} = PNG.sync.read(bytes);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] === 0) continue;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  if (right < 0 || (left === 0 && top === 0 && right === width - 1 && bottom === height - 1)) return bytes;
  const cropped = new PNG({width:right - left + 1, height:bottom - top + 1});
  for (let y = 0; y < cropped.height; y++) {
    const start = ((top + y) * width + left) * 4;
    data.copy(cropped.data, y * cropped.width * 4, start, start + cropped.width * 4);
  }
  return PNG.sync.write(cropped);
}

interface ItemSource {
  model(id: string): { resolve(key: string): string; tint?: { type?: string; default?: number } };
  png(key: string): Uint8Array | undefined;
}

// In GUI view the front faces of item/generated span the whole sprite.
// Apply the model tint to layer 0, then composite the untinted glass over it.
function composite(liquid: PNG, glass: PNG, color: number) {
  const image = new PNG({width:potionSize,height:potionSize});
  const tint = [color >> 16 & 255, color >> 8 & 255, color & 255];
  for (let i = 0; i < image.data.length; i += 4) {
    const front = glass.data[i+3], back = liquid.data[i+3] * (1 - front/255);
    const alpha = front + back;
    if (!alpha) continue;
    for (let k = 0; k < 3; k++) {
      const tinted = liquid.data[i+k] * tint[k] / 255;
      image.data[i+k] = Math.round((glass.data[i+k] * front + tinted * back) / alpha);
    }
    image.data[i+3] = Math.round(alpha);
  }
  return PNG.sync.write(image);
}

export function potionPlan(source: ItemSource) {
  const hash = createHash('sha256').update('java-potion-gui-1');
  function sprite(key: string) {
    const bytes = source.png(key);
    if (!bytes) return;
    const {width,height} = pngSize(bytes);
    if (width !== potionSize || height !== potionSize) return;
    hash.update(key).update(bytes);
    return bytes;
  }
  const empty = sprite(slot);
  const layers = containers.flatMap((id,index) => {
    const {resolve,tint} = source.model(nameOf(id));
    if (tint?.type !== 'minecraft:potion' || typeof tint.default !== 'number') return [];
    const liquid = sprite(resolve('#layer0')), glass = sprite(resolve('#layer1'));
    if (!liquid || !glass) return [];
    const fallback = tint.default;
    const variants = [id, ...(!index ? potions : [])].map(key =>
      ({file:potionFile(key),color:potionColor(nameOf(key),fallback)}));
    hash.update(JSON.stringify(variants));
    return [{liquid,glass,variants}];
  });
  return {
    fingerprint:hash.digest('hex'),
    generate() {
      const icons: Record<string,Uint8Array> = {};
      if (empty) icons[potionFile('empty')] = empty;
      for (const layer of layers) {
        const liquid = PNG.sync.read(Buffer.from(layer.liquid)), glass = PNG.sync.read(Buffer.from(layer.glass));
        for (const {file,color} of layer.variants) icons[file] = composite(liquid,glass,color);
      }
      return icons;
    },
  };
}
