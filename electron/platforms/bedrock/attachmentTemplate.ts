import { read } from '../../serialization/values';
import { formats } from './compatibility/bedrock';
import { digest } from '../../files';

export const generatedPath = (rp: string, id: string) =>
  rp + 'attachables/ml_' + digest(Buffer.from(id)).slice(0, 24) + '.json';

export function attachment(id: string, geometry: string, texture: string, armor=false,meshAlias?:string) {
  return { format_version: formats.attachable, 'minecraft:attachable': { description: {
    identifier: id, materials: armor ? {default:'armor',enchanted:'armor_enchanted'} :
      { default: 'entity_alphatest', enchanted: 'entity_alphatest_glint' },
    textures: { default: texture, enchanted: armor ? 'textures/misc/enchanted_actor_glint' : 'textures/misc/enchanted_item_glint',
      ...meshAlias && meshAlias!=='default'?{[meshAlias]:texture}:{} },
    geometry: { default: geometry }, render_controllers: [armor ? 'controller.render.armor' : 'controller.render.item_default'],
  } } };
}

// Only the unchanged, one-item template is owned by that item. Never infer
// ownership from an identifier or a filename alone.
export function isGeneratedAttachment(rp: string, path: string, value: unknown,meshAlias?:string) {
  const desc = read(value,'minecraft:attachable','description');
  const id = read(desc,'identifier'), geometry = read(desc,'geometry','default'), texture = read(desc,'textures','default');
  return typeof id === 'string' && typeof geometry === 'string' && typeof texture === 'string' &&
    path === generatedPath(rp, id) && [false,true].some(armor =>
      JSON.stringify(value) === JSON.stringify(attachment(id, geometry, texture, armor,meshAlias)));
}
