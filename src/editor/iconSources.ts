import { textureFile } from '../../electron/texture';
import type { Catalog, Entry, Kind } from '../../electron/platforms/bedrock/bedrock';
import { modelMaterials } from './modelPreviews';
import { builtinBlock } from '../../electron/platforms/bedrock/blocks/materials';
import type { IconScene } from './renderer/icon';
import { blockPlan, linkedMethod, type StaticSurface } from './renderer/resolve';

// A path identifies an exact catalog entry. Semantic references are only
// accepted when unambiguous within this project.
export type ModelRef = { path: string; geometry: string; clip?: string; attachment?: string };
export type ResourceRef = string | { kind: Kind; id: string } | ModelRef;
export interface IconSource {
  texture?: string;
  model?: {
    path?: string;
    hash?: string;
    id: string;
    format?: string;
    style: IconScene['style'];
    materials: Map<string, StaticSurface>;
  };
}

function unique<T>(map: Map<string, T | null>, key: string, value: T) {
  map.set(key, map.has(key) ? null : value);
}

export function iconSources(catalog: Catalog, target: string, material = modelMaterials(catalog)) {
  const paths = new Map<string, Entry>();
  const ids = new Map<string, Entry | null>();
  const models = new Map<string, Entry | null>();
  const clients = new Map<string, Entry | null>();
  const blocks = new Map<string, Entry | null>();
  const rp = catalog.roots.rp ?? '';
  const texture = (file: string) => (paths.get(file)?.kind === 'texture' ? file : undefined);
  const png = (name: string) => textureFile(rp+name,file=>paths.has(file));
  const plans = new Map<string, IconSource | undefined>();
  for (const entry of catalog.objects) {
    paths.set(entry.path, entry);
    if (entry.id) unique(ids, entry.kind + ':' + entry.id, entry);
    if (entry.kind === 'model') for (const id of entry.geometry ?? []) unique(models, id, entry);
    if (entry.clientModel) unique(clients, entry.clientModel.identifier, entry);
    for (const id of new Set(entry.blockModels)) if (!builtinBlock(id)) unique(blocks, id, entry);
  }

  function block(entry: Entry, inventory: boolean): IconSource | undefined {
    const plan = blockPlan(
      { data: entry.blockVisual ?? {}, identifier: entry.id, format: entry.format, target },
      inventory, catalog, paths, id => models.get(id)
    );
    const { id, style, materials } = plan;
    if (!plan.supported || !materials.size || [...materials.values()].some((s) => !s.file)) return;
    if (builtinBlock(id)) return { model: { id, style, materials,format:entry.format } };
    const model = plan.model;
    if (!model?.hash || model.issue || model.models?.[id]?.unsupported) return;
    return { model: { path: model.path, hash: model.hash, id, style, materials } };
  }

  function resolve(entry: Entry, ref?: ModelRef): IconSource | undefined {
    if (entry.issue) return;
    if (entry.kind === 'texture') return { texture: entry.path };
    if (entry.kind === 'particle' && entry.particleTexture) {
      const file = texture(png(entry.particleTexture));
      return file ? { texture: file } : undefined;
    }
    if (entry.kind === 'item') {
      // An attachable can describe a hand or armour slot, never the inventory sprite.
      const key = entry.icon;
      const file = key && Object.hasOwn(catalog.icons, key) && texture(catalog.icons[key]);
      return file ? { texture: file } : undefined;
    }
    if (entry.kind === 'block') return block(entry, true);
    if (entry.kind !== 'model' && entry.kind !== 'entity') return;
    const client = entry.kind === 'entity' && entry.id ? clients.get(entry.id) : undefined;
    if (entry.kind === 'entity' && !client) return;
    const id = client?.clientModel?.geometry ?? ref?.geometry ?? (catalog.imports[entry.path]?.preview || entry.id);
    if (!id) return;
    const model = client ? models.get(id) : entry;
    if (!model?.hash || model.issue || !model.geometry?.includes(id) ||
        model.models?.[id]?.unsupported && !model.models[id].base) return;
    const link = client?.clientModel;
    const spec = link ? { file: png(link.texture), method: linkedMethod(client.defaultMaterial) } : material(model.path,id,ref?.clip,ref?.attachment);
    const materials = new Map<string, StaticSurface>();
    if (spec === null || (spec && !texture(spec.file))) {
      // Keep the exact geometry recognizable in a preview slot even when
      // a referenced pack texture is unavailable or consumers disagree.
      if (!ref) return;
    } else if (spec) {
      materials.set('*', { file: spec.file, method: spec.method });
    } else {
      const owner = blocks.get(id);
      if (owner === null) return;
      if (owner) {
        const visual = block(owner, false);
        if (visual?.model?.id === id) return visual;
        if (!visual) return;
      }
      // Unbound geometry has no skin of its own. Use the viewport's neutral
      // material on the actual mesh; never guess a texture from a filename.
    }
    return { model: { path: model.path, hash: model.hash, id, style: {}, materials } };
  }
  return {
    entry(ref: ResourceRef) {
      return typeof ref === 'string' ? paths.get(ref) : 'path' in ref ? paths.get(ref.path) : (ids.get(ref.kind + ':' + ref.id) ?? undefined);
    },
    source(entry: Entry, ref?: ModelRef) {
      const key = ref ? JSON.stringify(ref) : entry.path;
      if (!plans.has(key)) {
        try {
          plans.set(key, resolve(entry,ref));
        } catch {
          plans.set(key, undefined);
        }
      }
      return plans.get(key);
    },
  };
}
