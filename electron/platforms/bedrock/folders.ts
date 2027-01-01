import { failure } from '../../i18n';
import { isMotion, plugin, type Catalog, type Entry } from './bedrock';
import { components } from './components';

export type Panel = 'assets' | 'content';
export interface Folder { id: string; name: string; parent: string; panel: Panel }
export interface Tree {
  version: 1;
  folders: Folder[];
  placement: Record<string, string>;
  order: Record<string, number>;
  componentOrder: Record<string, string[]>;
  displayNames?: Record<string,string>;
  motionNames?: Record<string,string>;
}
interface Insertion { id: string; side: 'before' | 'after' }
export const resourceId = (path: string) => 'resource:' + path;
export interface DeleteFile { path: string; hash: string }
export interface DeleteBaseline {
  imports: string | null;
  atlas: string | null;
  terrain: string | null;
  languages: Record<string, string | null>;
  attachments: DeleteFile[];
}
export type Organize =
  | { op: 'new'; panel: Panel; parent: string; name: string }
  | { op: 'motionName'; path:string; name:string }
  | { op: 'displayName'; path:string; name:string }
  | { op: 'rename'; id: string; name: string }
  | { op: 'move'; id: string; parent: string; insert?: Insertion }
  | { op: 'place'; path: string; parent: string; insert?: Insertion }
  | { op: 'placeMany'; paths: string[]; parent: string; insert?: Insertion }
  | { op: 'moveRows'; ids: string[]; parent: string; insert?: Insertion }
  | { op: 'removeFolders'; folders: string[] }
  | { op: 'components'; path: string; order: string[] }
  | { op: 'remove'; id: string; deleteFiles?: DeleteFile[]; expected?: DeleteBaseline; review?:string }
  | { op: 'delete'; folders?: string[]; deleteFiles: DeleteFile[]; expected: DeleteBaseline; review?:string };

export function initialTree(): Tree {
  return { version: 1, placement: {}, order: {}, componentOrder: {}, folders: [] };
}
export function libraryEntry(entry: Entry) {
  return plugin(entry.kind).section !== 'world' && entry.kind !== 'appearance';
}
export function parentOf(tree: Tree, entry: Entry) {
  const id = Object.hasOwn(tree.placement, entry.path) ? tree.placement[entry.path] : '';
  return id && tree.folders.some(f => f.id === id) ? id : '';
}

// Resource-library names are independent of platform filenames. Resolve one
// sibling at a time, using the same comparison as validateTree. Older trees
// can contain two same-name siblings from different panels. Never guess one.
export function folderPath(tree:Tree,id:string) {
  const names:string[]=[];
  while (id) {
    const folder=tree.folders.find(f=>f.id===id);
    if (!folder || names.length>=64) throw failure('errors.parent');
    names.unshift(folder.name);
    id=folder.parent;
  }
  return names.join('/');
}

export function ensureFolder(source:Tree,destination:string,newId:(parent:string,name:string)=>string,parent='') {
  if (typeof destination!=='string' || destination.length>256 ||
      parent && !source.folders.some(f=>f.id===parent)) throw failure('errors.folder');
  const tree=structuredClone(source);
  const parts=destination==='' || destination==='.' ? [] : destination.replaceAll('\\','/').split('/');
  for (const name of parts) {
    if (!name || name!==name.trim() || name==='.' || name==='..' || /[:\x00-\x1f\x7f]/.test(name))
      throw failure('errors.folder');
    const matches=tree.folders.filter(f=>f.parent===parent && f.name.trim().toLowerCase()===name.toLowerCase());
    if (matches.length>1) throw failure('errors.folderExists');
    if (matches.length) parent=matches[0].id;
    else {
      const id=newId(parent,name);
      tree.folders.push({id,name,parent,panel:'content'});
      parent=id;
    }
  }
  return {tree:validateTree(tree,source),parent};
}
export function branch(tree: Tree, id: string) {
  const ids = new Set([id]);
  for (const parent of ids) {
    for (const child of tree.folders) if (child.parent === parent) ids.add(child.id);
  }
  return ids;
}
export function members(catalog: Catalog, id: string) {
  const ids = branch(catalog.tree, id);
  return catalog.objects.filter(o => libraryEntry(o) && ids.has(parentOf(catalog.tree, o)));
}
function validOrder(ids: string[]) {
  return Array.isArray(ids) && new Set(ids).size === ids.length && ids.every(id => typeof id === 'string' && !!id);
}
// Stable sort leaves unranked children in their original catalog order.
export function byPosition(tree: Tree, a: string, b: string) {
  const rank = (id: string) => Object.hasOwn(tree.order, id) ? tree.order[id] : Number.MAX_SAFE_INTEGER;
  return rank(a) - rank(b);
}
function position(catalog: Catalog, tree: Tree, parent: string, ids: string[], insert?: Insertion) {
  const moving = new Set(ids);
  for (const id of ids) delete tree.order[id];
  if (!insert) return;
  // Resolve an anchor against the entire destination, including filtered and off-screen siblings.
  const dirs = tree.folders.filter(f => f.parent === parent).map(f => f.id);
  const files = catalog.objects.filter(o => libraryEntry(o) && parentOf(tree, o) === parent);
  const siblings = [...dirs, ...files.map(o => resourceId(o.path))].filter(key => !moving.has(key));
  siblings.sort((a, b) => byPosition(tree, a, b));
  const at = siblings.indexOf(insert.id);
  if (at < 0 || !['before','after'].includes(insert.side)) throw failure('errors.insert');
  siblings.splice(at + Number(insert.side === 'after'), 0, ...ids);
  siblings.forEach((key, index) => { tree.order[key] = index; });
}
export function validDisplayName(value:unknown): value is string {
  return typeof value==='string' && value.length<=80 && !/[\x00-\x1f]/.test(value);
}
// Use the original v1 key for motions so existing projects and older editors
// continue to agree. A paired biome is one resource, even in client-side pickers.
export function editorName(tree:Tree,entry:Pick<Entry,'kind'|'path'|'biomeAsset'>) {
  const {kind,path,biomeAsset:pair}=entry;
  const names=isMotion(kind)?tree.motionNames:tree.displayNames;
  const read=(key?:string)=>key && names && Object.hasOwn(names,key) ? names[key].trim() : undefined;
  return read(pair?.primary??path) || read(pair?.clientBiome);
}
export function setDisplayName(tree:Tree,entry:Pick<Entry,'kind'|'path'|'biomeAsset'>,name:string) {
  if (!validDisplayName(name)) throw failure('ac.labelError');
  const {kind,path,biomeAsset:pair}=entry;
  const key=isMotion(kind)?'motionNames':'displayNames';
  const primary=pair?.primary??path;
  if (pair?.clientBiome) delete tree[key]?.[pair.clientBiome];
  if (!name.trim()) delete tree[key]?.[primary];
  else (tree[key] ??= {})[primary]=name.trim();
}
export function clearFileSettings(tree: Tree, path: string) {
  delete tree.order[resourceId(path)];
  delete tree.placement[path];
  delete tree.componentOrder[path];
  delete tree.motionNames?.[path];
  delete tree.displayNames?.[path];
}
export function validateTree(tree: Tree, previous?: Tree) {
  for (const names of [tree?.motionNames,tree?.displayNames]) {
    if (names !== undefined && (!names || typeof names!=='object' || Array.isArray(names)
      || !Object.values(names).every(validDisplayName))) throw failure('errors.treeFormat');
  }
  if (tree?.version !== 1 || !Array.isArray(tree.folders) || tree.folders.length > 4096 ||
    [tree.placement, tree.order, tree.componentOrder].some(v => !v || typeof v !== 'object' || Array.isArray(v)) ||
    !Object.values(tree.order).every(n => Number.isSafeInteger(n) && n >= 0) ||
    !Object.values(tree.componentOrder).every(validOrder)) throw failure('errors.treeFormat');
  const dirs = new Map(tree.folders.map(f => [f.id, f]));
  const names = new Map<string, Folder>();
  const original = new Map(previous?.folders.map(f => [f.id, f]));
  const unchanged = (f: Folder) => !previous || (original.get(f.id)?.parent === f.parent && original.get(f.id)?.name === f.name);
  if (dirs.size !== tree.folders.length) throw failure('errors.folderId');
  for (const folder of tree.folders) {
    const { panel, id, name, parent } = folder;
    if (!['content','assets'].includes(panel) || typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id)
      || typeof parent !== 'string' || typeof name !== 'string' || !name.trim() || name.length > 80 || /[\\/\x00-\x1f]/.test(name)
      ) throw failure('errors.folder');
    const key = parent + '/' + name.trim().toLowerCase();
    const sibling = names.get(key);
    // Preserve same-name folders that used to live in separate roots.
    if (sibling && (sibling.panel === panel || !unchanged(sibling) || !unchanged(folder))) throw failure('errors.folderExists');
    names.set(key, folder);
    let current = parent;
    for (let depth = 1; current; depth++) {
      const ancestor = dirs.get(current);
      if (!ancestor || current === id || depth >= 64) throw failure('errors.cycle');
      current = ancestor.parent;
    }
  }
  for (const id of Object.values(tree.placement)) if (id !== '' && !dirs.has(id)) throw failure('errors.parent');
  return tree;
}

// Shared by the preview, the renderer baseline and the commit. Resolve
// unique sidecars once, even for a folder containing thousands of entities.
export function deletionCompanions(catalog:Catalog) {
  const linked=new Map<string,Entry[]>();
  const unique=new Map<string,Entry|undefined>();
  const byPath=new Map(catalog.objects.map(e=>[e.path,e]));
  function add(owner:Entry|undefined,child:Entry|undefined){
    if(!owner||!child?.hash||owner.path===child.path)return;
    const entries=linked.get(owner.path)??[];
    entries.push(child);
    linked.set(owner.path,entries);
  }
  for(const e of catalog.objects){
    const id=e.entityPart?.id??e.id;
    if(!id||(!e.entityPart&&e.kind!=='entity'&&e.kind!=='item'))continue;
    const key=(e.entityPart?.kind??e.kind)+'\0'+id;
    unique.set(key,unique.has(key)?undefined:e);
  }
  for(const e of catalog.objects){
    if(e.generatedFor)add(unique.get('item\0'+e.generatedFor),e);
    if(e.biomeAsset?.primary===e.path&&e.biomeAsset.clientBiome)add(e,byPath.get(e.biomeAsset.clientBiome));
    if(e.kind==='entity'&&e.id&&unique.get('entity\0'+e.id)===e){
      for(const kind of ['client','spawn'])add(e,unique.get(kind+'\0'+e.id));
    }
  }
  return linked;
}

export function deletionBaseline(catalog: Catalog, entries: Entry[]): DeleteBaseline {
  const companions=deletionCompanions(catalog);
  const selected=new Set(entries.map(e=>e.path));
  const attachments=entries.flatMap(e=>(companions.get(e.path)??[])
    .filter(side=>!selected.has(side.path)).map(side=>({path:side.path,hash:side.hash!})));
  return { imports: catalog.importsHash, atlas: catalog.atlasHash, terrain: catalog.terrainHash ?? null,
    languages: { ...catalog.languages.hashes }, attachments };
}

export function organize(catalog: Catalog, change: Organize, newId: string) {
  const tree = structuredClone(catalog.tree);
  if (change.op === 'removeFolders' || (change.op === 'delete' && change.folders?.length)) {
    // Dissolve selected folders only. Hidden and unselected children survive.
    const ids = change.folders!;
    const parents = new Map(tree.folders.map(f => [f.id, f.parent]));
    if (!validOrder(ids) || !ids.length || ids.some(id => !parents.has(id))) throw failure('errors.gone');
    const removed = new Set(ids);
    function survivingParent(id: string) {
      while (removed.has(id)) id = parents.get(id)!;
      return id;
    }
    for (const entry of catalog.objects.filter(libraryEntry)) {
      const parent = parentOf(tree, entry);
      if (removed.has(parent)) {
        tree.placement[entry.path] = survivingParent(parent);
        delete tree.order[resourceId(entry.path)];
      }
    }
    for (const [path, parent] of Object.entries(tree.placement)) tree.placement[path] = survivingParent(parent);
    tree.folders = tree.folders.filter(f => !removed.has(f.id));
    for (const id of ids) delete tree.order[id];
    for (const f of tree.folders) if (removed.has(f.parent)) {
      f.parent = survivingParent(f.parent);
      delete tree.order[f.id];
    }
    if (change.op === 'removeFolders') return validateTree(tree, catalog.tree);
  }
  if (change.op === 'delete') {
    for (const { path } of change.deleteFiles) clearFileSettings(tree,path);
  } else if (change.op==='displayName' || change.op==='motionName') {
    const entry=catalog.objects.find(o=>o.path===change.path && libraryEntry(o));
    if (!entry || change.op==='motionName' && !isMotion(entry.kind)) throw failure('errors.gone');
    setDisplayName(tree,entry,change.name);
  } else if (change.op === 'components') {
    const obj = catalog.objects.find(o => o.path === change.path);
    const keys = new Set(components.filter(rule => rule.kind === obj?.kind).map(rule => rule.key));
    const allowed = obj?.kind === 'particle' ? (key: string) => /^minecraft:(emitter|particle)_[a-z_]+$/.test(key)
      : (key: string) => keys.has(key);
    if (!obj || (obj.kind !== 'particle' && !keys.size) || !validOrder(change.order) || !change.order.every(allowed)) {
      throw failure('errors.order');
    }
    tree.componentOrder[obj.path] = [...change.order];
  } else if (change.op === 'new') {
    tree.folders.push({ id: newId, panel: change.panel, parent: change.parent, name: change.name.trim() });
  } else if (change.op === 'moveRows') {
    const {ids, parent, insert} = change;
    const dirs = new Map(tree.folders.map(f => [f.id, f]));
    const paths = new Map(catalog.objects.filter(libraryEntry).map(e => [resourceId(e.path), e.path]));
    if (!validOrder(ids) || !ids.length || ids.some(id => !dirs.has(id) && !paths.has(id))) throw failure('errors.gone');
    position(catalog, tree, parent, ids, insert);
    for (const id of ids) {
      const dir = dirs.get(id);
      if (dir) dir.parent = parent;
      else tree.placement[paths.get(id)!] = parent;
    }
  } else if (change.op === 'place' || change.op === 'placeMany') {
    const paths = change.op === 'place' ? [change.path] : change.paths;
    if (!validOrder(paths) || !paths.length) throw failure('errors.gone');
    const entries = new Map(catalog.objects.filter(libraryEntry).map(o => [o.path, o]));
    if (paths.some(path => !entries.has(path))) throw failure('errors.gone');
    if (change.insert || paths.some(path => parentOf(tree, entries.get(path)!) !== change.parent)) {
      position(catalog, tree, change.parent, paths.map(resourceId), change.insert);
    }
    for (const path of paths) tree.placement[path] = change.parent;
  } else {
    const folder = tree.folders.find(f => f.id === change.id);
    if (!folder) throw failure('errors.gone');
    if (change.op === 'rename') folder.name = change.name.trim();
    else if (change.op === 'move') {
      if (change.insert || folder.parent !== change.parent) position(catalog, tree, change.parent, [folder.id], change.insert);
      folder.parent = change.parent;
    }
    else if (change.op === 'remove') {
      const removed = change.deleteFiles ? branch(tree, folder.id) : new Set([folder.id]);
      tree.folders = tree.folders.filter(f => !removed.has(f.id));
      for (const id of removed) delete tree.order[id];
      for (const child of tree.folders) if (child.parent === folder.id) {
        child.parent = folder.parent;
        delete tree.order[child.id];
      }
      for (const [path, id] of Object.entries(tree.placement)) if (removed.has(id)) tree.placement[path] = folder.parent;
      for (const entry of members(catalog, folder.id)) {
        if (removed.has(parentOf(catalog.tree, entry))) delete tree.order[resourceId(entry.path)];
        if (change.deleteFiles) {
          clearFileSettings(tree,entry.path);
        } else if (parentOf(catalog.tree, entry) === folder.id) tree.placement[entry.path] = folder.parent;
      }
    } else throw failure('errors.operation');
  }
  return validateTree(tree, catalog.tree);
}
