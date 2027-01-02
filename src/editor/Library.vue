<script setup lang="ts">
import { t, display, failure, type Text } from '../../electron/i18n';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { platformOptions,scopeIcons } from './platformOptions';
import type {PlatformEntry} from '../../electron/application/itemTargets';
import type { Scope } from '../../electron/application/itemTargets';
import { LButton, LSegmentedControl, LIcon, LInput, LMenu, LTree, type MenuItem, type TreeMove, type TreeNode,
  type TreeRenameOptions, type TreeSelection, type TreeBulkOperation } from 'lattice-ui';
import { isMotion, plugin, resourceDecision, type Asset } from '../../electron/platforms/bedrock/compatibility/resources';
import { isNative, profile } from '../../electron/platforms/bedrock/native/registry';
import type { Catalog, Entry } from '../../electron/platforms/bedrock/bedrock';
import { resourceId, validDisplayName, validateTree, type Folder, type Organize } from '../../electron/platforms/bedrock/folders';
import { reportRenameFailure, treeCommandEvent } from './treeCommands';
import { projectRoot, folderId, icons, libraryOrder, libraryTree, libraryView, resourceTitle } from './libraryTree';
import { fileStem } from './imports';
import { creationMenu, creationSections } from './resourceCreation';
import { itemCommands,updatePlugins } from '../extensions';
import { beginDrag, folderType, resourceType } from './drag';
import { errorMessage } from '../start/projects';
import { personalIds, savedIds } from './preferences';
import Thumbnail from './Thumbnail.vue';
import MotionIcon from './controllers/MotionIcon.vue';
import EntityIcon from './entities/EntityIcon.vue';
import type FolderDialog from './FolderDialog.vue';
const props = defineProps<{
  projectPath: string; projectName: string; selected?: string; activeName?: string; dirty: Set<string>; catalog: Catalog;
  rename: (entry: Entry, value: string, languages: Catalog['languages']) => Promise<void>;
  folders?: InstanceType<typeof FolderDialog>; apply: (change: Organize, hash: string | null) => Promise<void>;
}>();
const emit = defineEmits<{
  extension:[id:string,path:string];
  platform:[rows:PlatformEntry[]];
  command: [id: string, folder?: string]; open: [path: string, inspectOnly?: boolean]; notify: [text: Text];
  import: [files: File[], parent: string | undefined, kind?: Asset | 'trade' | 'entity'];
  manage: [action: 'move' | 'duplicate', path: string, folder?:string];
}>();
const query = defineModel<string>('query', { required: true });
const area = ref<HTMLElement>();
void updatePlugins();
const tree = ref<InstanceType<typeof LTree>>();
// Opening a UI screen can replace the resource tree with the scene tree
// before Chromium delivers the last scroll queued by reveal().
function treeScroll(event: Event) {
  if (event.currentTarget !== tree.value?.$el) event.stopImmediatePropagation();
}
const menu = ref<InstanceType<typeof LMenu>>();
const platform=ref<Scope|''>('');
const byPath=computed(()=>new Map(props.catalog.platforms?.map(r=>[r.path,r])));
const scopeOptions=computed(()=>[{value:'' as const,icon:'list' as const,label:t('common.all')},...platformOptions()]);
const paths=computed(()=>platform.value?new Set(props.catalog.objects.filter(e=>
  (byPath.value.get(e.path)?.scope??'bedrock')===platform.value).map(e=>e.path)):undefined);
const world = computed(() => !!props.catalog.roots.world);
const title = computed(() => world.value ? t('kind.world') : t('commands.primaryPanel'));
const originalFolder = shallowRef<{ folder: Folder; label: string }>();
const organized=ref(false);
const virtual=computed(()=>!world.value&&!organized.value);
const model = computed(() => libraryTree(props.catalog, props.projectName, originalFolder.value,virtual.value));
// A single click can select another row without changing the open document.
const activeId = computed(() => {
  const id = props.selected && resourceId(props.selected);
  return id && model.value.resources.has(id) ? id : null;
});
const categories = computed(() => model.value.categories);
const view = computed(() => libraryView(model.value, query.value,paths.value));
const searching = computed(() => !!(query.value.trim() || platform.value));
const remembered = world.value ? personalIds('expanded.world.' + props.projectPath)
  : personalIds('expanded.project.' + props.projectPath, [
      projectRoot,
      ...savedIds('expanded.resources.' + props.projectPath, [
        ...savedIds('expanded.content.' + props.projectPath), ...savedIds('expanded.assets.' + props.projectPath),
      ]).filter(id => id !== 'root:assets'),
    ]);
const searchCollapsed = ref(new Set<string>());
watch([query, platform], () => searchCollapsed.value.clear());
const expanded = computed({
  get: () => searching.value ? view.value.expanded.filter(id => !searchCollapsed.value.has(id))
    : remembered.value.filter(id => id === projectRoot || model.value.dirs.has(id)),
  set(ids: string[]) {
    if (searching.value) {
      const open = new Set(ids);
      searchCollapsed.value = new Set(view.value.expanded.filter(id => !open.has(id)));
    } else remembered.value = ids;
  },
});
const cursor = ref<string | null>(null);
const selection = ref<string | null>(null);
const selectedIds = shallowRef<string[]>([]);
const order = computed(() => libraryOrder(view.value.nodes, expanded.value));
const isContent = (id: string) => model.value.resources.has(id)&&!model.value.resources.get(id)?.sourceOnly || !virtual.value&&model.value.dirs.has(id);
// The project heading can be focused independently of content selection.
// Search ancestors are navigation aids, not matches for Select All.
function selectionFilter(node: TreeNode, op: TreeBulkOperation) {
  return isContent(node.id) && (op !== 'all' || !view.value.matches || view.value.matches.has(node.id));
}
function acceptSelection({ ids, active }: TreeSelection) {
  // Preserve the previous single-row bookmark across a fold/filter. LTree hides
  // it and no command can target it. Always accept pruning of a batch.
  const [previous] = selectedIds.value;
  if (!ids.length && selectedIds.value.length === 1 && isContent(previous) && !order.value.has(previous)) return;
  selection.value = active;
  selectedIds.value = ids.length < 2 ? ids : active && !isContent(active) ? [active] : ids.filter(isContent);
}
function selectRow(id: string | null) {
  selection.value = cursor.value = id;
  selectedIds.value = id ? [id] : [];
}
watch(activeId, selectRow, { immediate: true });
watch(order, visible => {
  if (selectedIds.value.length > 1 && cursor.value && !visible.has(cursor.value))
    cursor.value = selectedIds.value.filter(id => visible.has(id)).at(-1) ?? null;
});
const rows = computed(() => {
  const visible = order.value;
  return selectedIds.value.filter(id => visible.has(id) && isContent(id)).sort((a,b) => visible.get(a)! - visible.get(b)!);
});
const targets=computed(()=>{
  const clicked=byPath.value.get(resource.value);
  if(!clicked)return [];
  if(rows.value.length<=1||!rows.value.includes(resourceId(resource.value)))return [clicked];
  return rows.value.flatMap(id=>byPath.value.get(model.value.resources.get(id)?.entry.path??'')??[]);
});
const chosen = computed(() => new Set(rows.value));
const selected = computed(() => rows.value.flatMap(id => model.value.resources.get(id)?.entry ?? []));
const selectedFolders = computed(() => rows.value.flatMap(id => model.value.dirs.get(id)?.folder ?? []));
function destination() {
  if(virtual.value)return '';
  const id = selection.value;
  if (!id || !chosen.value.has(id)) return '';
  const target = (key: string) => model.value.resources.get(key)?.parent ?? (model.value.dirs.has(key) ? key : '');
  const parent = target(id);
  return rows.value.every(key => target(key) === parent) ? parent : '';
}
function remove() {
  if (world.value) return;
  const id = selection.value;
  if (!id || !chosen.value.has(id)) return;
  if (selected.value.length || rows.value.length > 1) props.folders?.deleteSelection(selected.value, selectedFolders.value);
  else if (!virtual.value&&model.value.dirs.has(id)) props.folders?.show('remove', model.value.dirs.get(id)!.folder);
}
const sharedIds=computed(()=>{
  const seen=new Map<string,string>(),mixed=new Set<string>();
  for (const row of props.catalog.objects) if (row.id) {
    if (seen.has(row.id) && seen.get(row.id)!==row.kind) mixed.add(row.id);
    seen.set(row.id,row.kind);
  }
  return mixed;
});
const entry = (node: TreeNode) => model.value.resources.get(node.id)?.entry;
function rowAttrs(node: TreeNode) {
  const resource = model.value.resources.get(node.id);
  if (!resource) return { 'data-branch': model.value.dirs.get(node.id)?.folder.panel, 'data-directory': node.children ? '' : undefined,
    'data-root': node.id === projectRoot ? '' : undefined,
    'data-folder': node.children ? folderId(node.id) : undefined, 'data-kind': model.value.dirs.get(node.id)?.category };
  const e = resource.entry;
  return {
    'data-object': e.path, 'data-branch': plugin(e.kind).section, 'data-folder': resource.parent, 'aria-current': node.id === activeId.value,
    title: [resourceTitle(e), e.issue && display(e.issue)].filter(Boolean).join('\n'),
  };
}
const context = ref<Folder>();
const toolbar = ref(false);
const resource = ref('');
type RenameAction = 'resource-name' | 'editor-name' | 'file-name';
// Preserve F2 for localized game names until an explicit editor override exists.
function defaultRename(target: Entry): RenameAction {
  if(virtual.value&&!(isNative(target.kind)&&profile(target.kind).file))return 'file-name';
  return target.translation && target.hash && !target.editorName ? 'resource-name' : 'editor-name';
}
// Keep the original hashes for optimistic writes, even if a catalog refresh
// supplies another entry with the same path and label while the user types.
let requested: RenameAction | undefined;
let baseline: { catalog: Catalog; target?: Entry; action?: RenameAction } | undefined;
const renameAction = (target: Entry) => baseline?.action ?? requested ?? defaultRename(target);
function renameStarted(node: TreeNode) {
  const folder = model.value.dirs.get(node.id)?.folder;
  const target = entry(node);
  baseline = { catalog: props.catalog, target, action: target && renameAction(target) };
  if (folder) originalFolder.value = { folder, label: node.label };
}
function releaseBaseline() {
  originalFolder.value = undefined;
  baseline = undefined;
}
const renameFailed = reportRenameFailure(tree, issue => emit('notify', issue), releaseBaseline);
const renameOptions: TreeRenameOptions = {
  canRename(node) {
    const target = entry(node);
    return !world.value && isContent(node.id);
  },
  edit(node) {
    const target = entry(node);
    if (!target) return { value: node.label, label: t('folders.name') };
    const action = renameAction(target);
    if (action === 'file-name') {
      const value = fileStem(target.path);
      const suffix = target.path.slice(target.path.lastIndexOf('/') + 1 + value.length);
      return { value, suffix, label: t('studio.assetName') };
    }
    if (action === 'resource-name') return { value: target.gameName ?? target.label, label: t('library.gameName') };
    return { value: target.label, label: t('library.editorName') };
  },
  validate({ node, value }) {
    const target = entry(node);
    if (target && renameAction(target) === 'editor-name' && !validDisplayName(value)) return t('ac.labelError');
    if (target && renameAction(target) === 'file-name' && /[\\/]/.test(value)) return t('errors.assetType');
  },
  async save({ node, value, suffix, signal }) {
    if (signal.aborted) return;
    if (!baseline || world.value) throw failure('errors.conflict');
    const { catalog, target } = baseline;
    if (!target && originalFolder.value?.folder.id === node.id)
      return props.apply({ op: 'rename', id: node.id, name: value }, catalog.treeHash);
    if (!target || resourceId(target.path) !== node.id) throw failure('errors.conflict');
    const { path } = target;
    switch (renameAction(target)) {
      case 'resource-name': return props.rename(target, value, catalog.languages);
      case 'editor-name': return props.apply({ op: 'displayName', path, name: value }, catalog.treeHash);
      case 'file-name':
        if (!props.folders) throw failure('workbench.busy');
        const name=virtual.value?target.virtualPath??path:path;
        return props.folders.renameFile(target, name.slice(0, name.lastIndexOf('/') + 1) + value + suffix, catalog);
      default: throw failure('errors.conflict');
    }
  },
};
const creation = computed(() => {
  const sections = creationSections(props.catalog);
  return sections.length ? creationMenu(sections) : [];
});
const actions = computed(() => {
  const menu: MenuItem[] = [];
  if (world.value) return menu;
  const group = !toolbar.value && context.value?.id;
  const deletion: MenuItem = { id: 'asset-delete', icon: 'trash', shortcut: 'Delete',
    label: rows.value.length > 1 ? t('library.deleteMany', { count: rows.value.length }) : t('library.delete') };
  const references: MenuItem = {id:'asset-references',label:t('refs.title'),icon:'search'};
  const batch: MenuItem = {id:'asset-batch',label:t('refs.batch'),icon:'folder'};
  if ((resource.value || group) && rows.value.length > 1)
    return selectedFolders.value.length ? [deletion] : [references,batch,deletion];
  if (creation.value.length) menu.push({ id: 'create', label: t('library.new'), icon: 'plus', children: creation.value });
  if(!virtual.value)menu.push({ id: 'new', label: t('studio.new', { kind: t('library.folder') }), icon: 'folder', shortcut: 'Insert' });
  const imports: MenuItem[] = [];
  for (const e of categories.value) {
    if (isNative(e.kind)) continue;
    const gate = resourceDecision(props.catalog.target ?? '',e.kind);
    const label = e.label + (gate.allowed ? '…' : ' / '+display(gate.reason!));
    if (e.import) imports.push({ id: 'import-' + e.kind, label, disabled:!gate.allowed, icon: icons[e.kind] });
  }
  if (categories.value.some(e=>isNative(e.kind)))
    imports.push({id:'native-import',label:t('native.import')+'…',icon:'file'});
  if (props.catalog.roots.rp !== undefined && imports.length) {
    imports.unshift({ id: 'import-mixed', label: t('library.mixed'), icon: 'folder', disabled: imports.every(e => e.disabled) });
    if (imports.some(e=>e.id==='import-texture' && !e.disabled))
      imports.splice(1,0,{id:'import-texture-folder',label:t('library.textureFolder'),icon:'folder'});
  }
  if (imports.length) menu.push({ id: 'import', label: t('common.import'), icon: 'folder', children: imports });
  if (group || resource.value) menu.push({ id: 'split', label: '', separator: true });
  if (resource.value) {
    const target = model.value.resources.get(resourceId(resource.value))?.entry;
    const kind = target?.kind;
    const animation = isMotion(kind);
    const action = target && defaultRename(target);
    if(target?.virtualPath)menu.push({id:'copy-path',icon:'link',label:t('library.copyPath')});
    if(model.value.resources.get(resourceId(resource.value))?.sourceOnly)
      return [{id:'open',label:t('library.open'),icon:'file' as const},...menu.filter(item=>item.id==='copy-path')];
    const png = /\.png$/i.test(resource.value);
    menu.push({ id: 'open', label: kind && plugin(kind).inspector === 'asset' && kind!=='model' && !animation && !png ? t('library.inspect') : t('library.open'), icon: 'file' });
    if(targets.value.length)menu.push({id:'platform',label:t('studio.scope.platform'),icon:scopeIcons[targets.value[0].scope]});
    if(kind==='item'&&itemCommands.value.length){
      if(itemCommands.value.length===1)menu.push(itemCommands.value[0]);
      else menu.push({id:'plugins',label:t('plugins.title'),icon:'layers',children:itemCommands.value});
    }
    if (kind === 'trade') menu.push({ id:'trade-copy',label:t('loot.duplicate') });
    if (target?.translation && target.hash)
      menu.push({ id: 'resource-name', label: t('library.renameGame'), icon: 'text', shortcut: action==='resource-name'?'F2':undefined });
    menu.push({ id: animation?'motion-name':'editor-name', label: t('library.renameEditor'), icon: 'text', shortcut: action==='editor-name'?'F2':undefined });
    if (target?.editorName) menu.push({ id: 'reset-name', label:t('library.resetEditor'), icon:'reset' });
    if (animation || png || kind==='model') menu.push({ id: 'inspect', label: t('library.inspect'), icon: 'sliders' });
    if(!virtual.value)menu.push({ id: 'place', label: t('library.place'), icon: 'folder' });
    if (kind && !(isNative(kind) && profile(kind).file)) {
      if (virtual.value||!animation && !target?.translation) menu.push({ id: 'file-name', label: t('library.renameFile'), icon: 'file' });
      if (!virtual.value&&!isNative(kind) && (plugin(kind).pack === 'rp' || animation))
        menu.push({ id: 'asset-move', label: t('library.path'), icon: 'file' });
      else menu.push(batch);
    }
    menu.push(references);
    menu.push(deletion);
  } else if (group) menu.push({ id: 'rename', label: t('library.rename'), shortcut: 'F2' }, { id: 'move', label: t('library.move') },
    { id: 'remove', label: t('library.remove'), icon: 'trash', shortcut: 'Delete' });
  return menu;
});
const picker = ref<HTMLInputElement>();
const accept: Record<Asset | 'trade' | 'entity', string> = { entity:'.json', trade:'.json,.jsonc', texture: '.png,.tga,.jpg,.jpeg,.webp', model: '.json', controller: '.json', behaviorController: '.json', behaviorAnimation: '.json', animation: '.json', audio: '.ogg,.wav' };
let importing: Asset | 'trade' | 'entity' | undefined;
let importParent: string | undefined;
function picked() {
  const input = picker.value!;
  const files=Array.from(input.files??[]);
  const assets=input.webkitdirectory ? files.filter(file=>/\.(png|tga|jpe?g|webp)$/i.test(file.name) &&
    !file.webkitRelativePath.split('/').some(part=>part.startsWith('.'))) : files;
  if (files.length && !assets.length) emit('notify',t('library.noTextures'));
  if (assets.length) emit('import', assets, importParent, importing);
  input.value = '';
}
async function choose(id: string) {
  if(id==='copy-path'){
    const path=model.value.resources.get(resourceId(resource.value))?.entry.virtualPath;
    if(path)try{await navigator.clipboard.writeText(path);}catch(error){emit('notify',errorMessage(error));}
    return;
  }
  if(id.startsWith('ext:'))return emit('extension',id,resource.value);
  if(id==='platform')return emit('platform',targets.value);
  if (id === 'open' || id === 'inspect') return emit('open', resource.value, id === 'inspect');
  if (id.startsWith('import-') && id !== 'import-script') {
    picker.value!.webkitdirectory=id==='import-texture-folder';
    importing = id === 'import-mixed' ? undefined : picker.value!.webkitdirectory?'texture':id.slice(7) as typeof importing;
    importParent = context.value?.id ?? '';
    picker.value!.multiple = importing !== 'trade';
    picker.value!.accept = importing ? accept[importing] : '.png,.tga,.jpg,.jpeg,.webp,.json,.ogg,.wav';
    picker.value!.click();
    return;
  }
  if (id === 'trade-copy') return emit('manage','duplicate',resource.value,context.value?.id);
  if (id === 'reset-name') {
    const target = model.value.resources.get(resourceId(resource.value))?.entry;
    if (target?.editorName) void props.apply({op:'displayName',path:target.path,name:''},props.catalog.treeHash)
      .catch(error=>emit('notify',errorMessage(error)));
    return;
  }
  if (id === 'rename' || id === 'resource-name' || id === 'motion-name' || id === 'editor-name' || id === 'file-name') {
    const target = id === 'rename' ? context.value?.id : resourceId(resource.value);
    requested = id === 'rename' ? undefined : id === 'motion-name' ? 'editor-name' : id;
    // LTree validates the initial value again after the inline input mounts.
    try { if (target) await tree.value?.startRename(target); }
    finally { requested = undefined; }
    return;
  }
  if (id === 'asset-delete') return remove();
  if (id === 'asset-references' || id === 'asset-batch') {
    if (!world.value && selected.value.length)
      props.folders?.show(id==='asset-references'?'references':'batch',undefined,'',selected.value);
    return;
  }
  if (id === 'asset-move') return emit('manage', 'move', resource.value);
  if (id === 'new' || id === 'move' || id === 'remove' || id === 'place') {
    props.folders?.show(id, context.value, resource.value);
  } else {
    emit('command', id, context.value?.id ?? (id === 'import-script' ? '' : undefined));
  }
}
function activate(node: TreeNode) {
  const e = entry(node);
  if (e) emit('open', e.path);
}
function first() {
  for (const id of order.value.keys()) {
    const node = model.value.resources.get(id);
    if (node) return activate(node);
  }
}
function focus() {
  const input = area.value?.querySelector<HTMLInputElement>('.search input');
  input?.focus();
  input?.select();
}
async function scrollTo(path: string, explicit = false) {
  const id = resourceId(path);
  if (!model.value.resources.has(id)) return;
  selectRow(id);
  if (explicit&&paths.value&&!paths.value.has(path))platform.value='';
  await nextTick();
  await tree.value?.reveal(id);
}
function toolbarMenu(event: MouseEvent) {
  toolbar.value = true;
  resource.value = '';
  context.value = model.value.dirs.get(destination())?.folder;
  // The LMenu trigger wraps the whole tree. Anchor the toolbar popup to the
  // actual button so it can use the space below the toolbar.
  const button = event.currentTarget as HTMLElement;
  const { left, bottom } = button.getBoundingClientRect();
  menu.value?.openAt(new MouseEvent('click', { clientX: left, clientY: bottom }), button);
}
function setContext(id?: string) {
  toolbar.value = !id;
  const item = id ? model.value.resources.get(id) : undefined;
  resource.value = item?.entry.path ?? '';
  context.value = virtual.value?undefined:model.value.dirs.get(item?.parent ?? id ?? destination())?.folder;
}
function command(event: KeyboardEvent) {
  if (world.value || !treeCommandEvent(event) || event.ctrlKey || event.metaKey || event.shiftKey ||
      (event.key !== 'Insert' && event.key !== 'Delete')) return;
  event.preventDefault();
  event.stopPropagation();
  const id = cursor.value;
  if (event.repeat || !id || !order.value.has(id)) return;
  if (event.key === 'Delete') {
    if (chosen.value.has(id) || model.value.resources.has(id) && selected.value.length) remove();
  } else if (id === selection.value && rows.value.length <= 1) {
    setContext(id);
    if(!virtual.value)choose('new');
  }
}
function contextMenu(event: MouseEvent, node: TreeNode | null, open: (event: MouseEvent) => void) {
  event.preventDefault();
  if (world.value) {
    if (node) selectRow(node.id);
    return;
  }
  setContext(node?.id);
  open(event);
}
const movable = (node: TreeNode) => !world.value && isContent(node.id);
// Moving a selected folder implicitly moves its subtree. Do not flatten selected descendants.
const moving = computed(() => rows.value.filter(id => {
  let parent = model.value.dirs.get(id)?.folder.parent ?? model.value.resources.get(id)?.parent;
  while (parent) {
    if (chosen.value.has(parent)) return false;
    parent = model.value.dirs.get(parent)?.folder.parent;
  }
  return true;
}));
const isBatch = (node: TreeNode) => chosen.value.has(node.id) && rows.value.length > 1;
function start(event: DragEvent, node: TreeNode) {
  // A batch stays in the tree and must not bind its first file to an inspector slot.
  if (isBatch(node)) return event.stopPropagation();
  const item = entry(node);
  if (item) beginDrag(event, resourceType, item.path);
  else beginDrag(event, folderType, node.id);
}
// The tree rejects cycles and no-ops. Reuse the project rules for sibling names and depth.
// Cache per catalog so repeated dragover events do not keep validating the same destination.
const canDrop = computed(() => {
  const data = props.catalog.tree;
  const results = new Map<string, boolean>();
  return ({ source, target, insert }: TreeMove) => {
    if(virtual.value)return !!entry(source)&&!!target&&model.value.dirs.has(target.id)&&!insert;
    if (insert?.id === projectRoot || source.id === projectRoot) return false;
    const batch = isBatch(source);
    if (batch && insert && chosen.value.has(insert.id)) return false;
    if (batch ? !selectedFolders.value.length : entry(source)) return true;
    const parent = folderId(target?.id);
    const ids = batch ? moving.value : [source.id];
    const key = ids.join('|') + '/' + parent;
    if (!results.has(key)) {
      try {
        validateTree({ ...data, folders: data.folders.map(f => ids.includes(f.id) ? { ...f, parent } : f) }, data);
        results.set(key, true);
      } catch { results.set(key, false); }
    }
    return results.get(key)!;
  };
});
async function drop({ source, target, insert }: TreeMove) {
  const parent = folderId(target?.id);
  const item = entry(source);
  try {
    if(virtual.value){
      if(item&&target&&model.value.dirs.has(target.id)){
        const entries=isBatch(source)?selected.value:[item];
        const directory=target.id.slice('vfs:'.length);
        props.folders?.show('batch',undefined,'',entries,[],entries.map(e=>directory+'/'+e.path.split('/').at(-1)));
      }
      return;
    }
    const batch = isBatch(source) ? rows.value : undefined;
    const change: Organize = batch && selectedFolders.value.length ? { op: 'moveRows', ids: moving.value, parent, insert }
      : batch ? { op: 'placeMany', paths: selected.value.map(e => e.path), parent, insert }
      : item ? { op: 'place', path: item.path, parent, insert }
      : { op: 'move', id: source.id, parent, insert };
    await props.apply(change, props.catalog.treeHash);
    await nextTick();
    if (await tree.value?.reveal(source.id)) {
      selectRow(source.id);
      if (batch) selectedIds.value = batch.filter(id => order.value.has(id));
    }
  } catch (e) { emit('notify', errorMessage(e)); }
}
async function reveal(id: string) {
  if (await tree.value?.reveal(id)) selectRow(id);
}
defineExpose({ platform, focus, scrollTo, reveal, destination, commitRename: () => baseline && tree.value?.commitRename() });
</script>

<template>
  <aside ref="area" class="library" :data-section="world ? 'world' : 'resources'" :aria-label="title">
    <LMenu ref="menu" class="library-menu" :label="t('library.actions')" :items="actions" @select="choose">
      <template #trigger="{ openAt, opened }">
        <div class="browser">
          <div class="library-header">
            <div class="search" @keydown.esc="query = ''; platform = ''">
              <LInput v-model="query" type="search" @keydown.enter.prevent="first" icon="search" :label="t('library.search', { section: title })" :placeholder="t('common.search')"/>
              <LButton v-if="!world" variant="subtle" :icon="virtual?'layers':'folder'" icon-only
                       :label="t(virtual?'library.groups':'library.files')" @click="organized=!organized"/>
              <LButton v-if="!world" variant="subtle" icon="plus" icon-only :label="t('library.new')"
                       aria-haspopup="menu" :aria-expanded="toolbar && opened" @click="toolbarMenu"/>
              <LButton variant="subtle" icon="reset" icon-only :label="t('commands.refresh')" @click="emit('command', 'refresh')"/>
            </div>
            <LSegmentedControl v-if="catalog.platforms" data-platform-filter v-model="platform" class="scope-filter" icon-only
               :options="scopeOptions" :label="t('studio.scope.platform')"/>
          </div>
          <LTree ref="tree" @scroll.capture="treeScroll" :reorderable="!world" :label="title" :aria-haspopup="world ? undefined : 'menu'" :row-height="29"
                 :nodes="view.nodes" :row-attrs="rowAttrs" v-model:expanded="expanded"
                 :model-value="selection" v-model:focused="cursor" @activate="activate"
                 :multiple="!world" :marquee="!world" :selected-ids="selectedIds" :selection-filter="selectionFilter"
                 @selection-change="acceptSelection" @keydown="command"
                 :rename="world ? undefined : renameOptions" @rename-start="renameStarted" @rename-error="renameFailed"
                 @rename-success="releaseBaseline" @rename-cancel="releaseBaseline"
                 :movable="movable" :can-drop="canDrop" @node-dragstart="start" @node-drop="drop"
                 @node-contextmenu="(event, node) => contextMenu(event, node, openAt)">
            <template #icon="{ node }">
              <EntityIcon v-if="entry(node)?.kind==='entity'&&!entry(node)?.issue"/>
              <MotionIcon v-else-if="isMotion(entry(node)?.kind) && !entry(node)?.issue" :kind="entry(node)!.kind"/>
              <Thumbnail v-else-if="entry(node) && !entry(node)?.issue" :path="entry(node)!.path" :fallback="node.icon" preheat/>
              <LIcon v-else :name="node.icon!" :class="{ warning: entry(node)?.issue }"/>
            </template>
            <template #default="{ node }">
              <span>{{ !virtual && node.id === activeId && !entry(node)?.editorName && activeName || node.label }}</span>
            </template>
            <template #rename-error="{ message }">{{ display(errorMessage(message)) }}</template>
            <template #trailing="{ node }">
              <small v-if="node.id === projectRoot && view.empty">{{ t('library.noResults') }}</small>
              <template v-if="entry(node)">
                <small v-if="sharedIds.has(entry(node)!.id??'')" class="kind-hint">{{ plugin(entry(node)!.kind).label }}</small>
                <span v-if="!platform&&byPath.get(entry(node)!.path)?.scope==='common'" class="scope-mark" :title="t('studio.scope.common')"><LIcon name="layers"/></span>
                <span v-if="!platform&&byPath.get(entry(node)!.path)?.scope==='java'" class="scope-mark" :title="t('studio.scope.java')"><LIcon name="code"/></span>
                <i v-if="dirty.has(entry(node)!.path)">●</i>
                <small v-if="(entry(node)!.controllers ?? entry(node)!.animations ?? []).length>1" class="motion-count">{{ (entry(node)!.controllers ?? entry(node)!.animations)!.length }}</small>
                <small v-if="!virtual && entry(node)!.kind === 'script'">{{ entry(node)!.path.split('.').at(-1)?.toUpperCase() }}</small>
              </template>
            </template>
            <template #empty>{{ searching ? t('library.noResults') : t('library.empty') }}</template>
          </LTree>
        </div>
      </template>
    </LMenu>
    <input v-if="!world" ref="picker" hidden type="file" multiple @change="picked"/>
  </aside>
</template>

<style scoped>
.library :deep(.l-tree-row[data-root]) { font-weight: 650; }
.library-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 8px 7px;
  border-bottom: 1px solid var(--l-line);
  flex: none;
}
.scope-filter { display: grid; width: 100%; flex: none; }
.scope-mark { display:inline-flex; color:var(--l-accent); }
.scope-mark :deep(svg) { width:14px; height:14px; }
.library, .browser { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.library { container-type: inline-size; --l-control-h: 26px; font-size: 12.5px; overflow: hidden; }
.library .library-menu { flex: 1; display: block; min-height: 0; }
.library-menu :deep(.l-menu-list) {
  max-height: min(440px, calc(100dvh - 12px));
  overflow-y: auto;
  overscroll-behavior: contain;
}
.search { display: flex; align-items: center; gap: 4px; }
.search :deep(.l-field) { flex: 1; min-width: 0; border-radius: 4px; }
.search :deep(input) { min-width: 0; font-size: 12px; }
.library :deep(.l-tree) { flex: 1; margin: 0 5px; padding-top: 4px; --l-tree-indent: 14px; background: transparent; }
.library :deep(.l-tree-row) { border-radius: 3px; }
.library :deep([data-directory]) { font-weight: 500; }
.library :deep([data-object]) { color: var(--l-text-2); }
.library :deep(.l-tree-row[aria-selected=true]) { color: var(--l-text); }
.library :deep([aria-current=true] > .l-icon), i { color: var(--l-accent); }
.library :deep(.l-tree-row > .l-icon) { width: 15px; height: 15px; }
.library :deep(.l-tree-row > .thumbnail) { width: 21px; height: 21px; margin-inline: -3px; }
.library :deep([aria-current=true] > .thumbnail) { color: var(--l-accent); }
.library :deep(.l-tree-row > .warning) { color: var(--l-accent-amber); }
small { color: var(--l-text-3); font-size: 11px; font-variant-numeric: tabular-nums; }
@container (max-width: 170px) {
  .search .l-button:last-child, small { display: none; }
  .library :deep(.l-tree-row > .thumbnail) { width:16px; height:16px; margin-inline:0; }
}
</style>
