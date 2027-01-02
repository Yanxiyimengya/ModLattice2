import { nativeKinds, profile, type NativeKind, type Family } from '../../electron/platforms/bedrock/native/registry';
import { filterTree, type IconName, type TreeNode } from 'lattice-ui';
import type { Catalog, Entry } from '../../electron/platforms/bedrock/bedrock';
import { panels, resourceTypes, plugin, type Kind } from '../../electron/platforms/bedrock/compatibility/resources';
import { byPosition, libraryEntry, parentOf, resourceId, type Folder } from '../../electron/platforms/bedrock/folders';

export function folderLabel(folder: Folder) {
  return folder.name;
}
const nativeIcons:Record<Family,IconName>={terrain:'layers',structures:'vector3',gameplay:'code',environment:'color',bindings:'link',interface:'layers'};
export const icons: Record<Kind, IconName> = {
  ...Object.fromEntries(nativeKinds.map(k=>[k,nativeIcons[profile(k).family]])) as Record<NativeKind,IconName>,
  fog:'sliders',clientBiome:'color',biome:'layers',
  item: 'layers', block: 'vector3', entity: 'eye', loot: 'layers', trade: 'link', recipe: 'list', script: 'code', texture: 'color',
  audio: 'scrub', animation: 'command', controller: 'link', behaviorController: 'link', behaviorAnimation: 'scrub', model: 'vector3', appearance: 'sliders', particle: 'star',
  config: 'settings', map: 'layers', packs: 'link',
};
// Reserved only in the view. Persisted folder IDs cannot contain a colon.
export const projectRoot = 'root:project';
export const folderId = (id?: string) => id === projectRoot ? '' : id ?? '';
export function resourceTitle(entry: Entry) {
  const ids = entry.nativeIds ?? entry.controllers ?? entry.animations ?? entry.geometry ?? [];
  return [...new Set([entry.label, plugin(entry.kind).label, entry.id, ...ids, entry.virtualPath??entry.path])].filter(Boolean).join('\n');
}
interface Directory extends TreeNode {
  folder: Folder;
  category?: Kind;
  children: TreeNode[];
}
interface Resource extends TreeNode {
  entry: Entry;
  parent: string;
  sourceOnly?: boolean;
}

export function projectFolders(catalog: Catalog) {
  return [...catalog.tree.folders];
}

/** Directory IDs and native paths stay in separate namespaces. No writes to the catalog. */
export function libraryTree(catalog: Catalog, projectName: string, original?: { folder: Folder; label: string },files=false) {
  const sections = panels(catalog.roots);
  const world = !!catalog.roots.world;
  const categories = sections.flatMap(section => resourceTypes(catalog.target ?? '', catalog.roots, section));
  const folders: Folder[] = world
    ? categories.map(e => ({ id: e.kind, parent: '', panel: 'content', name: e.label }))
    : files?[]:projectFolders(catalog);
  const dirs = new Map<string, Directory>();
  const resources = new Map<string, Resource>();
  const nodes: TreeNode[] = [];
  const children = (id: string) => dirs.get(id)?.children ?? nodes;
  for (const folder of folders) {
    const category = categories.find(c => c.kind === folder.id)?.kind;
    // A language switch in another window must not look like a concurrent folder rename.
    const label = original?.folder.id === folder.id && original.folder.name === folder.name
      ? original.label : folderLabel(folder);
    dirs.set(folder.id, {
      id: folder.id, label, folder, category, children: [],
      icon: world && category ? icons[category] : 'folder',
    });
  }
  // A directory can precede its parent in folders.json after a move.
  for (const dir of dirs.values()) children(dir.folder.parent).push(dir);
  const byAlias=new Map(catalog.objects.map(row=>[row.path,row]));
  const entries:Entry[]=files?(catalog.entries??[]).flatMap((file):Entry[]=>{
    if(!file.virtualPath||file.folder)return [];
    const entry=byAlias.get(file.path);
    if(entry)return [entry];
    if(!/\.(?:jsonc?|[cm]?js|ts|mcfunction|molang|txt|md|lang|xml|ya?ml|toml|properties|glsl|hlsl|material)$/i.test(file.path))return [];
    return [{path:file.path,virtualPath:file.virtualPath,label:file.virtualPath.split('/').at(-1)!,kind:'config'}];
  }):catalog.objects;
  for (const entry of entries) {
    if(entry.biomeAsset&&entry.path!==entry.biomeAsset.primary)continue;
    const section = plugin(entry.kind).section;
    if(!files&&(!sections.includes(section) || (!world && !libraryEntry(entry))))continue;
    let parent = files?'':section === 'world' ? entry.kind : parentOf(catalog.tree, entry);
    let label=entry.label;
    if(files&&!world){
      const parts=(entry.virtualPath??'/'+entry.path).slice(1).split('/');
      label=parts.pop()!;
      for(const name of parts){
        const id=(parent||'vfs:')+'/'+name;
        if(!dirs.has(id)){
          const folder:Folder={id,name,parent,panel:'content'};
          const dir:Directory={id,label:name,icon:'folder',children:[],folder};
          dirs.set(id,dir);
          children(parent).push(dir);
        }
        parent=id;
      }
    }
    const resource: Resource = {
      id: resourceId(entry.path), label, icon: entry.issue ? 'alert' : icons[entry.kind], entry, parent,
      sourceOnly:files&&(!byAlias.has(entry.path)||!libraryEntry(entry)),
    };
    resources.set(resource.id, resource);
    children(parent).push(resource);
  }
  if (!world) {
    const compare = (a: TreeNode, b: TreeNode) => files?
      Number(!!b.children)-Number(!!a.children)||a.label.localeCompare(b.label,undefined,{numeric:true}):
      byPosition(catalog.tree, a.id, b.id);
    nodes.sort(compare);
    for (const dir of dirs.values()) dir.children.sort(compare);
  }
  // Hide the duplicate-name suffix only in the tree, leaving the project name intact.
  const label = projectName.replace(/\s*(?:\(\d+\)|（\d+）)$/, '') || projectName;
  const root: TreeNode = { id: projectRoot, label, icon: 'folder', children: nodes };
  return { nodes: world ? nodes : [root], dirs, resources, categories };
}

// Organize and delete must receive rows in project order, even for reverse ranges
// or Ctrl-clicks and even when only a virtual window is mounted.
export function libraryOrder(nodes: readonly TreeNode[], expanded: readonly string[]) {
  const open = new Set(expanded);
  const order = new Map<string, number>();
  function visit(list: readonly TreeNode[]) {
    for (const node of list) {
      order.set(node.id, order.size);
      if (node.children && open.has(node.id)) visit(node.children);
    }
  }
  visit(nodes);
  return order;
}

export function libraryView(model: ReturnType<typeof libraryTree>, query: string, visible?:ReadonlySet<string>) {
  const text = query.trim().toLowerCase();
  const { dirs, resources } = model;
  const matches = text || visible ? new Set<string>() : undefined;
  function match(node: TreeNode) {
    const resource = resources.get(node.id);
    if (!resource) return !visible && node.label.toLowerCase().includes(text);
    const { entry, parent } = resource;
    return (!visible || visible.has(entry.path)) && (!text ||
      [entry.id,entry.nativeRoot,...entry.nativeIds??[],...entry.soundIds??[],...entry.namedSoundIds??[], ...(entry.animations ?? entry.controllers ?? entry.geometry ?? []),
        entry.label, ...entry.searchNames??[], entry.translation, entry.virtualPath, entry.path, entry.kind, plugin(entry.kind).label, dirs.get(parent)?.label, entry.particleTexture, ...entry.particleRefs ?? []]
        .join(' ').toLowerCase().includes(text));
  }
  const filtered = matches ? filterTree(model.nodes, node => {
    if (!match(node)) return false;
    matches.add(node.id);
    return true;
  }) : undefined;
  if (filtered && !filtered.nodes.length && model.nodes[0]?.id === projectRoot) {
    return { matches, nodes: [{ ...model.nodes[0], children: [] }], expanded: [], empty: true };
  }
  return { matches, nodes: filtered?.nodes ?? model.nodes, expanded: filtered?.expanded ?? [], empty: false };
}
