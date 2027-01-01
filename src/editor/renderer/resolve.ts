import { playerArmor } from '../../../electron/platforms/bedrock/items/presets';
import { capability, ruleFor } from '../../../electron/platforms/bedrock/compatibility/bedrock';
import { context } from '../../../electron/platforms/bedrock/compatibility/target';
import { msg, failure, type Message } from '../../../electron/i18n';
import { object, strictJson, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import type { DiskFile } from '../../../electron/api';
import type { Appearance } from '../geometry';
import type { Point } from './packet';
import type { Limb } from './skin';
import type { Method, Surface } from './surface';
import { bindings, builtinBlock, crossBlock, faces, fullBlock, fullCube, legacyFullBlock, rotatedDown, geometryId, geometryMatches,
  legacyMap, materialSlots, methods } from '../../../electron/platforms/bedrock/blocks/materials';

type Read = (path: string) => Promise<Pick<DiskFile, 'content' | 'hash'>>;
type Fields = Record<string, unknown>;
export interface BlockInput {
  data: Fields;
  format?: string;
  identifier?: string;
  target?: string;
}
const makeCube = (identifier:string,rotateDown=false)=>JSON.stringify({
  'minecraft:geometry': [
    {
      description: { identifier, texture_width: 16, texture_height: 16 },
      bones: [
        {
          name: 'block',
          cubes: [
            {
              origin: [-8, 0, -8],
              size: [16, 16, 16],
              // The explicit v1 identifier and unupgraded documents retain
              // the original DOWN orientation even on newer engines.
              uv: Object.fromEntries(faces.map((face) => [face, { material_instance: face,
                ...(face === 'down' && !rotateDown ? { uv: [16,16], uv_size: [-16,-16] } : { uv: [0, 0], uv_size: [16, 16] }) }])),
            },
          ],
        },
      ],
    },
  ],
});
export const cube=makeCube(fullBlock);
const fixed=makeCube(fullBlock,true),original=makeCube(legacyFullBlock);
// Vanilla's cross is two intersecting vertical planes with a single skin.
const cross = JSON.stringify({ 'minecraft:geometry': [{
  description: { identifier: crossBlock, texture_width: 16, texture_height: 16 },
  bones: [{ name: 'cross', cubes: [-45,45].map(angle => ({
    origin: [-8,0,0], size: [16,16,0], pivot: [0,8,0], rotation: [0,angle,0],
    uv: { north: { uv: [0,0] }, south: { uv: [16,0], uv_size: [-16,16] } },
  })) }],
}] });
export const builtinSource = (id:string,format?:string) => id===crossBlock?cross:
  id===legacyFullBlock?original:rotatedDown(id,format)?fixed:cube;
export async function decode(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}
const string = (value: unknown) => (typeof value === 'string' ? value : '');
function vector(value: unknown) {
  if (Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)) return value as Point;
}

export type StaticSurface = Omit<Surface, 'image'> & { file: string };

// Resolve native visual components without image decoding. Both the live viewport
// (which may have unsaved drafts) and the catalog use the same material rules.
export function blockPlan(block: BlockInput, inventory: boolean, catalog: Catalog,
    paths = new Map(catalog.objects.map(o => [o.path,o])),
    lookup: (id: string) => Entry | undefined | null = id => {
      const matches = geometryMatches(catalog,id);
      return matches.length === 1 ? matches[0] : undefined;
    }) {
  const notes = new Set<Message>();
  const c = block.data;
  let visual = c['minecraft:item_visual'];
  if (inventory && visual && !capability(context(block.target ?? '',block.format),'block.item_visual').allowed) {
    notes.add(msg('preview.visual',{version:ruleFor('block.item_visual')!.format!}));
    visual = undefined;
  }
  const item = inventory && object(visual) ? visual : undefined;
  const geometry = item ? item.geometry : c['minecraft:geometry'];
  const id = geometryId(geometry);
  if (!id || (item && !geometry)) throw failure('preview.geometry');
  const declarations = item ? item.material_instances : c['minecraft:material_instances'];
  const old = catalog.legacyBlocks?.[block.identifier ?? ''] as { textures?: unknown; carried_textures?:unknown } | undefined;
  const instances = object(declarations) ? declarations :
    declarations === undefined && !item && fullCube(id) ? legacyMap(inventory?old?.carried_textures??old?.textures:old?.textures) : {};
  const materials = new Map<string, StaticSurface>();
  let supported = true;
  if (Object.keys(instances).length > 64) throw failure('preview.instances');
  const model = builtinBlock(id) ? undefined : lookup(id);
  const info = model?.models?.[id];
  const { slots, missing } = bindings(instances, materialSlots(geometry, info));
  if (missing.length && !(fullCube(id) && !Object.keys(instances).length))
    notes.add(msg('blocks.unassigned', { names: missing.join(', ') }));
  const unavailable = new Set<string>();
  let variants = false;
  for (const { name: key, texture: label, def, path, circular } of slots) {
    if (!def || !label) {
      if (!def && path.size) notes.add(msg(circular ? 'preview.circular' : 'preview.unresolved', { key }));
      // Mask any wildcard when an explicit slot is empty or invalid.
      materials.set(key, { file: '', method: 'opaque' });
      supported = false;
      continue;
    }
    const terrain = catalog.terrain;
    const row = terrain && Object.hasOwn(terrain,label) ? paths.get(terrain[label]) : undefined;
    const file = row?.kind === 'texture' && !row.issue ? row.path : '';
    if (file && Object.hasOwn(catalog.terrainVariants ?? {},label)) variants = true;
    if (!file) unavailable.add(label);
    const known = methods.find(name=>name===def.render_method);
    if (def.render_method !== undefined && !known) supported = false;
    const method: Method = known ?? 'opaque';
    const dim = def.face_dimming !== false;
    const ao = def.ambient_occlusion !== false && def.ambient_occlusion !== 0;
    const emission = Math.min(15, Math.max(0, Number(c['minecraft:light_emission']) || 0)) / 15;
    materials.set(key, { file, method, dim, emission, ao });
  }
  for (const name of unavailable) notes.add(msg('preview.noTexture', { name }));
  if (variants) notes.add(msg('preview.variants'));
  const style: Appearance = { shape: 'block' };
  // A normal block uses one asset in all three views. Carry its hand poses
  // with the asset so switching hands or cameras never needs another mesh.
  if (info?.handTransforms && capability(context(block.target ?? catalog.target ?? '', info.format),
      'geometry.item_display_transforms').allowed) style.handTransforms = info.handTransforms;
  if (object(geometry) && object(geometry.bone_visibility)) {
    const visibility = geometry.bone_visibility;
    style.visibility = Object.fromEntries(Object.entries(visibility).filter((pair):pair is [string,boolean] => typeof pair[1] === 'boolean'));
    if (Object.values(visibility).some((v) => typeof v !== 'boolean')) {
      supported = false;
      notes.add(msg('preview.dynamic'));
    }
  }
  const t = c['minecraft:transformation'];
  if (!item && object(t)) {
    style.transform = { rotation: vector(t.rotation), translation: vector(t.translation), scale: vector(t.scale) };
    if (t.rotation_pivot || t.scale_pivot) {
      if (capability(context(block.target ?? '',block.format),'block.transformation.rotation_pivot').allowed) {
        style.transform.rotationPivot = vector(t.rotation_pivot);
        style.transform.scalePivot = vector(t.scale_pivot);
      } else notes.add(msg('preview.pivot',{version:ruleFor('block.transformation.rotation_pivot')!.format!}));
    }
  }
  return { id, model, style, materials, notes, supported, rotatedDown:rotatedDown(id,block.format) };
}

export function bindSurfaces<T>(materials: Map<string, StaticSurface>, images: Map<string, T>) {
  const slots = new Map<string, Omit<Surface, 'image'> & { image?: T }>();
  const shared = new Map<string, Omit<Surface, 'image'> & { image?: T }>();
  for (const [key, spec] of materials) {
    const signature = JSON.stringify(spec);
    if (!shared.has(signature)) {
      const { file, ...surface } = spec;
      shared.set(signature, { ...surface, image: images.get(file) });
    }
    slots.set(key, shared.get(signature)!);
  }
  return slots;
}

export async function blockSource(block: BlockInput, inventory: boolean, catalog: Catalog, read: Read) {
  const { id, model, style, materials, notes } = blockPlan(block,inventory,catalog);
  const builtin = builtinBlock(id);
  if (!builtin && (!model || model.issue)) throw failure('preview.noModel', { id });
  const path = builtin ? '@' + id : model!.path;
  const disk = builtin ? { content: builtinSource(id,block.format), hash: undefined } : await read(path);
  if (model?.hash && model.hash !== disk.hash) throw failure('studio.reselect');
  const sources = new Map<string, string>();
  const hashes: string[] = [];
  for (const { file } of materials.values()) {
    if (!file || sources.has(file)) continue;
    const png = await read(file);
    sources.set(file, png.content);
    hashes.push(png.hash);
  }
  async function appearance(): Promise<Appearance> {
    const images = new Map<string, HTMLImageElement>();
    let pixels = 0;
    for (const [file, content] of sources) {
      const image = await decode(content);
      pixels += image.naturalWidth * image.naturalHeight;
      if (pixels > 32 * 1024 * 1024) throw failure('preview.pixels');
      images.set(file, image);
    }
    return { ...style, slots: bindSurfaces(materials, images) };
  }
  return { id, path, disk, appearance, signature: JSON.stringify([[...materials], hashes, style.visibility, style.transform, style.handTransforms,rotatedDown(id,block.format)]),
    note: notes.size ? msg('errors.multiple', { issues: [...notes] }) : '' };
}

export async function blockAppearance(block: BlockInput, inventory: boolean, catalog: Catalog, read: Read) {
  const { appearance, ...source } = await blockSource(block, inventory, catalog, read);
  return { ...source, style: await appearance() };
}

export function wearLimb(component: unknown): Limb | undefined {
  if (!object(component)) return;
  const piece=playerArmor(component.slot);
  // Paired leg and foot bones are matched individually in attachGear. The pelvis is only a fallback.
  return piece==='helmet'?'head':piece?'body':undefined;
}

export const linkedMethod = (method = ''): Method =>
  /blend|translucent/.test(method) ? 'blend' : /double.?sided/.test(method) ? 'double_sided' : 'alpha_test';

export async function linkedSource(attachment: string | undefined, material: string | undefined, read: Read, defaultMethod?: Method,
    localImage?:Pick<DiskFile,'content'|'hash'>) {
  const [definition, png] = await Promise.all([
    attachment ? read(attachment) : undefined,
    material ? read(material) : localImage,
  ]);
  const desc = definition && strictJson(definition.content)['minecraft:attachable']?.description;
  const method = string(desc?.materials?.default);
  const dynamic =
    desc?.scripts?.animate || desc?.render_controllers?.some?.((v: unknown) => v !== 'controller.render.item_default' && v !== 'controller.render.armor');
  // A static attachable's identifier selects the item, not a GPU resource.
  // The caller already keys by mesh and shape. Keep scripted definitions isolated.
  const shared = desc && !desc.scripts && !desc.animations && !dynamic &&
    (desc.render_controllers === undefined || Array.isArray(desc.render_controllers));
  const resolved = defaultMethod ?? linkedMethod(method);
  return {
    async appearance(): Promise<Appearance> {
      const image = png?.content;
      const spec: Surface = { image: image ? await decode(image) : undefined, method: resolved };
      return { slots: new Map([['*', spec]]) };
    },
    signature: JSON.stringify([shared ? 'static' : definition?.hash, png?.hash, resolved]),
    note: dynamic ? msg('preview.static') : '',
  };
}
