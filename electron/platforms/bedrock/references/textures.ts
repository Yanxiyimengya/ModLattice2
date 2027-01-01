import type { Catalog } from '../bedrock';

export type Atlas = 'icon' | 'terrain';
export type TextureBinding = {
  key: string;
  path: string;
  textureHash: string;
  atlas: string;
  atlasHash: string | null;
  pending: boolean;
};
export type ResourceSave = {
  creationScope?:'common'|'java';
  placement?: {virtualFolder:string;treeHash:string|null;nextTreeHash:string|null};
  icon: TextureBinding | null;
  files: { path: string; hash: string | null; nextHash: string | null }[];
};

// Reservations belong to the open workspace. Never merge them into the disk
// catalog itself, which is also used by export, deletion and conflict checks.
export function textureMap(catalog: Catalog, type: Atlas): Record<string,string> {
  const map = Object.assign(Object.create(null), type === 'icon' ? catalog.icons : catalog.terrain);
  for (const row of catalog.pendingTextures ?? [])
    if (row.type === type && !Object.hasOwn(map,row.key)) map[row.key] = row.path;
  return map;
}

export function texturePrefix(type: Atlas, texture: string) {
  return (type === 'terrain' ? 'ml_block_' : 'ml_') +
    texture.replace(/^textures\//,'').toLowerCase().replace(/[^a-z0-9_]/g,'_');
}

// Resolve only native, indexed textures. A short name is a convenience, never
// permission to pick the first of several files or to invent a filesystem path.
export function resolveTexture(catalog: Catalog, type: Atlas, reference: string) {
  const rp = catalog.roots.rp;
  if (rp === undefined) return;
  const map = textureMap(catalog,type);
  const byKey = Object.hasOwn(map,reference);
  const suffix=reference.match(/\.(png|tga)$/i)?.[0].toLowerCase();
  const name = suffix?reference.slice(0,-4):reference;
  const matches = catalog.objects.filter(row => {
    if (row.kind !== 'texture' || !row.path.startsWith(rp+'textures/') || !/\.(png|tga)$/i.test(row.path)) return false;
    if (byKey) return row.path === map[reference];
    if (suffix && !row.path.toLowerCase().endsWith(suffix)) return false;
    const path = row.path.slice(0,-4);
    const native = path.slice(rp.length);
    return name === path || name === native || name === 'RP/'+native ||
      name === native.slice('textures/'.length) || name === native.split('/').at(-1) ||
      name === texturePrefix(type,native);
  });
  if (matches.length > 1) return 'ambiguous';
  const entry = matches[0];
  if (entry) return {entry, key: byKey ? reference : undefined};
}
