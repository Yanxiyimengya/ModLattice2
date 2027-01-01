import {inventoryName} from '../../../electron/platforms/bedrock/blocks/inventoryName';

// Display aliases never enter a registry or change the ID committed by the picker.
export function blockSprite<T extends {image?:string;baked?:boolean}>(images:ReadonlyMap<string,T>,id:string) {
  const own=images.get(id);
  if (own?.baked || !id.startsWith('minecraft:')) return own;
  // Double slabs have no inventory entry. Prefer the baked full block when available.
  if(id.endsWith('_double_slab')){
    const base=id.slice(0,-'_double_slab'.length);
    const full=images.get(base+'_planks')??images.get(base)??images.get(base+'s');
    if(full?.baked)return full;
  }
  const alias=images.get('minecraft:'+inventoryName(id.slice(10)));
  return alias?.baked || !own?.image ? alias??own : own;
}
