import { textureFile } from '../../electron/texture';
import { computed, shallowRef, type Ref } from 'vue';
import type { Catalog, Entry } from '../../electron/platforms/bedrock/bedrock';
import type { ModelRef } from './iconSources';
import { linkedMethod } from './renderer/resolve';

export interface PreviewOption {
  value: string;
  label: string;
  kind: 'model' | 'item' | 'player' | 'texture';
  path?: string;
  id?: string;
  clip?: string;
  attachment?: string;
  texture?: string;
  drop?: string;
  locate?: string;
}

export function previewRef(row: PreviewOption): ModelRef | string | undefined {
  return row.path && row.id
    ? { path:row.path, geometry:row.id, clip:row.clip, attachment:row.attachment }
    : row.path;
}

const modelKey = (path: string, geometry: string) => JSON.stringify([path, geometry]);

// Texture mesh aliases resolve through the actual client or attachable, even
// when that geometry is not its default. Never infer a skin from a filename.
export function modelMaterials(catalog: Catalog, local = new Map<string,string>()) {
  const textures = new Set<string>();
  const byGeometry = new Map<string, Entry[]>();
  const aliases=new Map<string,Map<string,string[]>>();
  for (const row of catalog.objects) if (row.kind==='model') {
    for (const [id,info] of Object.entries(row.models??{})) if (info.meshTextures?.length) {
      if (!aliases.has(id)) aliases.set(id,new Map());
      aliases.get(id)!.set(row.path,info.meshTextures);
    }
  }
  for (const row of catalog.objects) {
    if (row.kind === 'texture' && !row.issue) textures.add(row.path);
    const id = (row.clientModel ?? row.attachment)?.geometry;
    for (const name of new Set([id,...row.modelBindings?.geometry??[]])) {
      if (!name || name!==id && !aliases.has(name)) continue;
      if (!byGeometry.has(name)) byGeometry.set(name, []);
      byGeometry.get(name)!.push(row);
    }
  }
  function native(owner: Entry,geometry:string,alias?:string) {
    const link = owner.clientModel ?? owner.attachment;
    const named=owner.modelBindings?.textures;
    const value=alias && named && Object.hasOwn(named,alias)?named[alias]:
      (!alias||alias==='default')&&link?.geometry===geometry?link.texture:undefined;
    if (!value) return;
    const file = textureFile((catalog.roots.rp ?? '')+value,p=>textures.has(p));
    return { file, method: linkedMethod(owner.defaultMaterial), native:true, missing:!textures.has(file) };
  }
  return (path: string, geometry: string, clip?: string, attachment?: string) => {
    const owners = byGeometry.get(geometry);
    if (owners?.length) {
      const alias=aliases.get(geometry)?.get(path)?.[0];
      const matches = owners.filter(o => attachment ? o.path === attachment
        : clip && Object.values(o.animationRefs ?? {}).includes(clip));
      const sources = (matches.length ? matches : owners).flatMap(o=>native(o,geometry,alias)??[]);
      const first = sources[0];
      if (first && sources.every(s => s.file === first.file && s.method === first.method)) return first;
      // Multiple distinct skins. Only a concrete consumer can disambiguate them.
      if (!local.has(modelKey(path,geometry))) return null;
    }
    const file = local.get(modelKey(path,geometry));
    if (file && textures.has(file)) return { file, method:linkedMethod(), native:false, missing:false };
  };
}

export function createModelPreviews(project: string, catalog: Ref<Catalog>) {
  const key = 'modlattice.modelTextures.' + project;
  const local = shallowRef(new Map<string,string>());
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(saved)) local.value = new Map(saved.filter(pair =>
      Array.isArray(pair) && pair.length===2 && pair.every(value => typeof value==='string')));
  } catch { /* Preferences are optional. */ }
  const index = computed(() => modelMaterials(catalog.value, local.value));
  function set(path: string, geometry: string, file: string | null) {
    if (!geometry || (file && !catalog.value.objects.some(e => e.kind==='texture' && e.path===file && !e.issue))) return;
    const next = new Map(local.value);
    const id = modelKey(path, geometry);
    if (file) next.set(id, file);
    else next.delete(id);
    persist(next);
  }
  function forget(paths: Set<string>) {
    const next = new Map(local.value);
    for (const [id, texture] of next) {
      if (paths.has(texture)) next.delete(id);
      else {
        try { if (paths.has(JSON.parse(id)[0])) next.delete(id); }
        catch { next.delete(id); }
      }
    }
    if (next.size !== local.value.size) persist(next);
  }
  function persist(next: Map<string,string>) {
    local.value = next;
    try {
      if (next.size) localStorage.setItem(key, JSON.stringify([...next]));
      else localStorage.removeItem(key);
    } catch { /* Keep working in this project for the session. */ }
  }
  return { index, set, forget, get: (path:string, id:string) => local.value.get(modelKey(path,id)) };
}
export type ModelPreviews = ReturnType<typeof createModelPreviews>;
