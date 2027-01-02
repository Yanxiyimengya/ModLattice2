import {read as readValue,text} from '../../electron/serialization/values';
import { t, msg, failure, type Text, type Message } from '../../electron/i18n';
import { eggName } from '../../electron/platforms/bedrock/entities/schema';
import { primaryLocale, texts } from '../../electron/platforms/bedrock/languages';
import type { useInspectorWrites } from './projectSave';
import { problemRows } from './consoleMessages';
import type { Slot } from './drag';
import { providePreviews } from './previews';
import { initialTree } from '../../electron/platforms/bedrock/folders';
import { folderLabel } from './libraryTree';
import { textureImport, type ImportDestination } from './resources/textureImport';
import { computed, provide, nextTick, ref, shallowRef, watch } from 'vue';
import { errorMessage, type Project } from '../start/projects';
import { appearance, itemFields, parseItem, type Property } from './items';
import {oldItem} from '../../electron/platforms/bedrock/items/overrides';
import type { DiskFile } from '../../electron/api';
import { isMotion } from '../../electron/platforms/bedrock/compatibility/resources';
import type { AnimationLink } from '../../electron/platforms/bedrock/animationLinks';
import { assetPath, maxImportEncoded, maxImportGroup, panels, plugin, type AssetOffer, type Asset, type Catalog, type ImportOptions } from '../../electron/platforms/bedrock/bedrock';
import { isNative } from '../../electron/platforms/bedrock/native/registry';
import { isResourceOnly } from './native/presentation';
import type { useDocuments } from './documents';
import { fileStem, inspectFile, inspectGroup, prepare, storedFile, unsupportedDrop } from './imports';
import type StudioDialog from './StudioDialog.vue';

export function nameCells(table: Catalog['languages'], key: string, value: string, entity: boolean) {
  const locale = primaryLocale(table.locales);
  const cells = [{ key, locale, value }];
  const egg = entity && table.strings[eggName(key)]?.[locale];
  if (egg && egg === table.strings[key]?.[locale]) cells.push({ key: eggName(key), locale, value });
  return cells;
}

export function useStudio(props: { session: string; project: Project }, docs: ReturnType<typeof useDocuments>,
  refresh: () => Promise<void>, notify: (message: Text) => void, showInspector: () => void,
  writes: ReturnType<typeof useInspectorWrites>, selectedDestination: () => string) {
  const { files, selected, current, close, open, focus, reload, editJson } = docs;
  const studio = ref<InstanceType<typeof StudioDialog>>();
  const catalog = shallowRef<Catalog>({ languages: { locales: [], hashes: {}, strings: {} }, tree: initialTree(), treeHash: null, roots: {}, objects: [], warnings: [], icons: {}, imports: {}, importsHash: null, atlasHash: null });
  const previews = providePreviews(props.session, catalog, () => props.project.version, props.project.path);
  function warm(path: string) {
    if (/\.(png|tga|geo\.json)$/i.test(path)) void previews.thumbnail(path, undefined, true).catch(() => {});
  }
  const picking = ref(false);
  const binding = ref(false);
  const dragging = ref(false);
  const previewGeneration = ref(0);
  const entry = computed(() => catalog.value.objects.find(row => row.path === selected.value));
  const sections = computed(() => panels(catalog.value.roots));
  const visual = computed(() => !!entry.value && !current.value?.sourceMode && plugin(entry.value.kind).inspector === 'item');
  const parsed = computed(() => visual.value && current.value
    ? parseItem(current.value, catalog.value, props.project) : {});
  const item = computed(() => parsed.value.item);
  const model = computed(() => item.value && appearance(item.value.id, catalog.value));
  const pickerSlot = ref<Slot>('icon');
  const models = computed(() => catalog.value.objects.filter(o => o.kind === 'model'));
  const textures = computed(() => catalog.value.objects.filter(o => o.kind === 'texture'));
  const canBind = computed(() => catalog.value.roots.rp !== undefined && !(item.value?.override && oldItem(item.value.override)));
  const iconPath = computed(() => {
    const key = item.value?.icon || item.value?.override?.preview?.key;
    return key && Object.hasOwn(catalog.value.icons, key) ? catalog.value.icons[key] : undefined;
  });
  const stockId=computed(()=>{
    const row=item.value;
    if (!row?.override?.preview || iconPath.value || row.icon && row.icon!==row.override.preview.key) return;
    return row.id;
  });
  const pngHash = ref('');
  const png = ref('');
  const imageIssue = ref<Text>('');
  // Inspections do not create a document or replace the active editor and its undo stack.
  const inspectedPath = ref('');
  const inspected = computed(() => catalog.value.objects.find(row => row.path === inspectedPath.value));
  const inspectedResourcePath = ref('');
  const inspectedResource = computed(() => catalog.value.objects.find(row => row.path === inspectedResourcePath.value));
  const assetDisk = shallowRef<DiskFile>();
  const assetError = ref<Text>('');
  const assetRevision = ref(0);
  function clearInspection() { inspectedPath.value = ''; inspectedResourcePath.value = ''; }
  watch(selected, clearInspection);
  watch(inspected, obj => { if (!obj) inspectedPath.value = ''; });
  watch(inspectedResource, obj => { if (!obj) inspectedResourcePath.value = ''; });
  watch([inspectedPath, assetRevision], async ([path], old, cleanup) => {
    let stale = false;
    cleanup(() => { stale = true; });
    assetError.value = '';
    if (path !== old[0]) assetDisk.value = undefined;
    if (!path) return;
    try {
      const result = await previews.readDisk(path);
      if (!stale) assetDisk.value = result;
    } catch (reason) {
      if (!stale) { assetError.value = errorMessage(reason); assetDisk.value = undefined; }
    }
  });
  watch([iconPath,stockId,()=>props.project.version,previewGeneration], async ([path,id,version], old, cleanup) => {
    let stale = false;
    cleanup(() => { stale = true; });
    imageIssue.value = '';
    if (old[0]!==path || old[1]!==id || old[2]!==version) {png.value='';pngHash.value='';}
    if (!path && !id) return;
    try {
      const disk = path?await previews.readDisk(path):await window.desktop.stockItemPreview(props.session,id!);
      if (!stale) { pngHash.value = disk?.hash??''; png.value = disk?.content??''; }
    } catch (reason) {
      if (!stale) { png.value = ''; imageIssue.value = errorMessage(reason); }
    }
  });
  function changeName(value: string) {
    const key = entry.value?.kind === 'block' || entry.value?.kind==='entity' ? entry.value.translation : item.value?.translation;
    if (!key) return property('name', value);
    const cells = nameCells(catalog.value.languages, key, value, entry.value?.kind === 'entity');
    const path = texts(catalog.value.roots) + cells[0].locale + '.lang';
    let hashes: typeof catalog.value.languages.hashes | undefined;
    writes.schedule('name:' + key, { path, write: async () => {
      if (files.some(doc => /(^|\/)texts\//.test(doc.path) && (doc.external || doc.dirty || doc.saving))) throw failure('studio.tableDraft');
      hashes ??= { ...catalog.value.languages.hashes };
      const changed = await window.desktop.saveLanguages(props.session, { hashes, locales: [], cells });
      await refresh();
      for (const doc of files) if (changed.includes(doc.path) && !doc.dirty) await reload(doc);
    } });
  }
  function property(key: Property, value: string | number | boolean) {
    if (!item.value || key==='icon' && !item.value.canEditIcon) return;
    const path = key === 'icon' ? [...itemFields.icon, ...item.value.iconField]
      : key === 'name' && typeof item.value.components['minecraft:display_name'] === 'string' ? itemFields.name.slice(0,2) : itemFields[key];
    editJson(['minecraft:item', ...path], value);
  }
  const atlasDoc = () => files.find(f => f.path === catalog.value.roots.rp + 'textures/item_texture.json');
  const pendingModel = ref('');
  function chooseAsset(path: string) {
    const model = pendingModel.value;
    pendingModel.value = '';
    return model ? bindSlot('model',model,path) : bindSlot(pickerSlot.value,path);
  }
  function pick(slot: Slot) {
    pendingModel.value = '';
    pickerSlot.value = slot;
    picking.value = true;
  }
  const failedBinding=shallowRef<{resource:string;reason:Text;retry:()=>Promise<void> | undefined}>();
  let activeBinding:Promise<void>|undefined;
  const bindingWrite=()=>activeBinding;
  function bindSlot(slot:Slot,path:string,material?:string){
    if(binding.value)return activeBinding;
    if(failedBinding.value?.resource===current.value?.path)failedBinding.value=undefined;
    const op=applySlot(slot,path,material).finally(()=>{if(op===activeBinding)activeBinding=undefined;});
    return activeBinding=op;
  }
  async function applySlot(slot: Slot, path: string, material?: string) {
    const doc = current.value;
    const active = item.value;
    if (!doc || !active || !canBind.value || binding.value || doc.external) return;
    if (slot==='icon' && !active.canEditIcon) return;
    const asset = catalog.value.objects.find(o => o.path === path);
    if (path && (!asset || asset.issue || asset.kind !== (slot === 'model' ? 'model' : 'texture'))) {
      return notify(slot === 'model' ? msg('studio.dropModel') : msg('studio.dropTexture'));
    }
    if (slot === 'icon' && !path) {
      const original = active.components['minecraft:icon'];
      if (original && typeof original === 'object' && (Object.keys(original).length > 1 || Object.keys(readValue(original,'textures') ?? {}).length > 1)) {
        return notify(msg('studio.extendedIcon'));
      }
      editJson(['minecraft:item', ...itemFields.icon], undefined);
      return;
    }
    const revision = doc.revision;
    const linked = model.value;
    if (slot !== 'icon' && (entry.value?.id !== active.id || entry.value?.hash !== doc.disk.hash)) {
      return notify(msg('studio.saveItem'));
    }
    const currentModel = slot === 'model' ? path : linked?.path;
    const geometry = slot === 'model' ? catalog.value.imports[path]?.preview || asset?.id : linked?.id;
    const texture = slot === 'material' ? path || iconPath.value : material || linked?.texture || iconPath.value;
    if (slot === 'model' && currentModel && !texture) {
      if (!textures.value.length) return notify(msg('studio.importTexture'));
      pendingModel.value = path;
      pickerSlot.value = 'material';
      await nextTick();
      picking.value = true;
      return;
    }
    if (slot !== 'icon' && currentModel && !texture) return notify(msg('studio.bindIcon'));
    const attachment = catalog.value.objects.find(o => o.attachment?.items.includes(active.id));
    const atlas = atlasDoc();
    if (slot === 'icon' && atlas && (atlas.dirty || atlas.external || atlas.saving)) return notify(msg('studio.saveAtlas'));
    if (slot !== 'icon' && files.some(f => (f.path === attachment?.path || f.path === currentModel) && (f.external || f.saving || f.dirty))) {
      return notify(msg('studio.saveModels'));
    }
    binding.value = true;
    try {
      const image = slot === 'icon' ? path : texture;
      const pixels=image && (slot==='icon'||currentModel)?await window.desktop.readDocument(props.session,image):undefined;
      if (pixels) {
        const img = new Image();
        img.src = pixels.content;
        await img.decode();
      }
      if (slot !== 'icon' && currentModel) {
        const disk = await window.desktop.readDocument(props.session, currentModel);
        await previews.mesh(currentModel, true, geometry ?? '', disk,false,pixels);
      }
      if (doc !== current.value || doc.revision !== revision || doc.external) throw failure('studio.changed');
      if (slot === 'icon') {
        const address=catalog.value.objects.find(e=>e.path===path)?.virtualPath;
        const key = await window.desktop.registerIcon(props.session, address??path, catalog.value.atlasHash, true);
        await refresh();
        if (doc === current.value && doc.revision === revision && !doc.external) {
          property('icon',address?.startsWith('/textures/')?address:key);
          clearInspection();
        } else notify(msg('studio.reselect'));
        return;
      }
      const changed = await window.desktop.updateAttachment(props.session, {
        id: active.id, model: currentModel, texture, geometry,
        wearableSlot: text(readValue(active.components,'minecraft:wearable','slot')) ?? '', expected: attachment?.hash ?? null,
      });
      const source = files.find(f => f.path === changed);
      if (source && !source.dirty) {
        if (currentModel) await reload(source);
        else await close(source);
      }
      clearInspection();
      await refresh();
      notify(currentModel ? msg('studio.linked') : msg('studio.unlinked'));
    } catch (reason) {
      const message=errorMessage(reason);
      const resource=doc.path;
      failedBinding.value={resource,reason:msg('errors.file',{path:resource,reason:path?msg('errors.file',{path,reason:message}):message}),retry:()=>{
        if(current.value!==doc||doc.external||doc.revision!==revision){notify(msg('studio.reselect'));return;}
        return bindSlot(slot,path,material);
      }};
      notify(message);
    }
    finally { binding.value = false; }
  }
  async function bindAnimation(link: AnimationLink) {
    const active = item.value;
    const doc = current.value;
    if (!active || !doc || binding.value || doc.external) return;
    if (entry.value?.id !== active.id || entry.value?.hash !== doc.disk.hash) return notify(msg('studio.saveItem'));
    const attachment = catalog.value.objects.find(o => o.path === model.value?.attachment);
    if (!attachment?.hash) return notify(msg('assets.attachFirst'));
    const clip = link.clip;
    const animation = clip ? catalog.value.objects.find(o => (o.kind === 'animation' || o.kind === 'controller') && (o.animations ?? o.controllers)?.includes(clip)) : undefined;
    if (clip && (!animation || animation.issue)) return notify(msg('assets.animationMissing'));
    if (files.some(f => (f.path === attachment.path || f.path === animation?.path)
      && (f.external || f.saving || f.dirty))) return notify(msg('studio.saveRelated'));
    binding.value = true;
    try {
      const changed = await window.desktop.updateAttachment(props.session, {
        id: active.id, expected: attachment.hash, animation: { ...link, hash: animation?.hash },
      });
      const source = files.find(f => f.path === changed);
      if (source && !source.dirty && !source.external && !source.saving) await reload(source);
      await refresh();
      notify(msg('assets.animationSaved'));
    } catch (reason) { notify(errorMessage(reason)); }
    finally { binding.value = false; }
  }
  async function openObject(path: string, inspectOnly = false) {
    path=catalog.value.objects.find(o=>o.path===path)?.biomeAsset?.primary??path;
    const obj = catalog.value.objects.find(o => o.path === path);
    if (!obj) {
      if(catalog.value.entries?.some(row=>row.path===path&&!row.folder)){
        clearInspection();
        await open(path);
      }
      return;
    }
    if (!inspectOnly && /\.png$/i.test(path)) {
      clearInspection();
      await open(path);
      if (current.value?.path === path && current.value.pixels) showInspector();
      return;
    }
    const animation = (isMotion(obj.kind) || obj.kind==='model') && !inspectOnly;
    if ((!animation && plugin(obj.kind).inspector === 'asset') || /\.(png|tga)$/i.test(path)) {
      inspectedResourcePath.value = '';
      if (inspectedPath.value === path) assetRevision.value++;
      inspectedPath.value = path;
      showInspector();
      return;
    }
    const nativeKind = obj.subpack?.kind ?? obj.kind;
    if (isNative(nativeKind) && isResourceOnly(nativeKind)) {
      inspectedPath.value = '';
      try {
        await docs.ensureDocument(path, true);
        inspectedResourcePath.value = path;
        showInspector();
      } catch (reason) { notify(errorMessage(reason)); }
      return;
    }
    if (!/\.(jsonc?|[cm]?js|ts|txt|mcfunction|mcstructure)$/i.test(path)) {
      return notify(msg('studio.world'));
    }
    clearInspection();
    const doc = files.find(f => f.path === path);
    if (doc) doc.sourceMode = false;
    await open(path);
    if (current.value?.path !== path) return;
    current.value.sourceMode = false;
    if (animation || obj.kind === 'entity' || obj.kind === 'particle' || obj.kind === 'recipe' || obj.kind === 'trade') showInspector();
    else if (!visual.value && obj.kind !== 'block' && obj.kind !== 'loot') { await nextTick(); focus(); }
  }
  async function ready(path: string, previous?: string) {
    await refresh();
    if (previous) previewGeneration.value++;
    if (previous && previous !== path) {
      const doc = files.find(f => f.path === previous);
      if (doc) await close(doc);
      await docs.checkDisk();
    }
    if (!path) return;
    const link=catalog.value.objects.find(e=>e.path===path)?.biomeAsset;
    const doc = files.find(f => f.path === path||link&&(f.path===link.biome||f.path===link.clientBiome));
    if(doc&&link&&(!doc.biome||doc.biome.biome!==link.biome||doc.biome.clientBiome!==link.clientBiome)){
      if(!await close(doc))return;
    }else if (doc && !doc.dirty) await reload(doc);
    await openObject(path);
  }
  const missing = computed(() => {
    const paths = new Set(catalog.value.objects.map(o => o.path));
    return Object.entries(catalog.value.imports).filter(([path, rule]) => rule.source && !paths.has(path)).map(([path]) => path);
  });
  const importing = ref(false);
  async function reimport(path: string, hash: string | null, options: ImportOptions) {
    if (importing.value || binding.value) return false;
    if (files.some(doc => doc.path === path && (doc.external || doc.dirty || doc.saving))) {
      notify(msg('studio.saveAsset'));
      return false;
    }
    importing.value = true;
    try {
      const { importsHash, imports } = catalog.value;
      const rule = imports[path];
      if (!rule?.source || !importsHash) throw failure('studio.noRecord');
      const file = storedFile(await window.desktop.originalAsset(props.session, path, importsHash), rule.name);
      const source = await inspectFile(file, options.kind);
      if (source.options.kind !== options.kind) throw failure('studio.wrongType');
      source.stem = fileStem(path);
      source.options = { ...options };
      if (options.preview && !source.choices.includes(options.preview)) source.options.preview = source.choices[0];
      const payload = await prepare(source, importsHash, { path, hash });
      const previous = previews.stamp(path);
      await window.desktop.importAsset(props.session, payload);
      // Publish the new fingerprint and settings before requesting thumbnails.
      // A restore or an identical reimport may leave the catalog stamp unchanged.
      await refresh();
      if (previews.stamp(path) === previous) previews.invalidate([path]);
      warm(path);
      const doc = files.find(f => f.path === path);
      if (doc && !doc.dirty && !doc.saving) await reload(doc);
      if (inspectedPath.value === path) assetRevision.value++;
      if (path === iconPath.value || path === model.value?.path || path === model.value?.texture) previewGeneration.value++;
      notify(hash ? msg('assets.reimported', { path }) : msg('assets.restored', { path }));
      return true;
    } catch (reason) { notify(errorMessage(reason)); return false; }
    finally { importing.value = false; }
  }
  function restore(path: string) {
    const { scale, algorithm, kind, folder, preview, loop } = catalog.value.imports[path];
    return reimport(path, null, { scale, algorithm, kind, folder, preview, loop });
  }
  const problems = computed(() => problemRows({
    doc: current.value, catalog: catalog.value.warnings, issues: item.value?.issues,
    errors: [
      { source: 'item', message: parsed.value.error, path: current.value?.path },
      { source: 'texture', message: imageIssue.value, path: iconPath.value },
      { source: 'model', message: model.value?.error, path: current.value?.path },
    ],
    missing: missing.value, busy: binding.value || importing.value, restore,
    // Visual editors already show actionable rows for these checks. Keep
    // Monaco markers, source-mode diagnostics and unrelated schema errors.
    markers: docs.problems.value.filter(m=>{
      const doc=current.value;
      if(!doc?.model||!doc.revision||doc.sourceMode||m.path!==doc.path||m.source!=='Bedrock')return true;
      return !(entry.value?.kind==='recipe' && m.code==='recipe' ||
        entry.value?.kind==='entity' && m.code==='component-version');
    }),
    jump(marker) { void docs.navigate(marker.path, marker); },
  }));
  const dropFolder = ref('');
  function dropTarget(event: DragEvent) {
    const target = event.target as Element;
    const row = target.closest<HTMLElement>('[data-section=resources] [role=treeitem][data-folder]:not([inert])');
    // An explicit root has an empty data-folder. Only an absent row inherits the selection.
    const parent = row?.dataset.folder ?? selectedDestination();
    return { parent };
  }
  async function drop(event: DragEvent) {
    dragging.value = false;
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    const { parent } = dropTarget(event);
    const list = Array.from(event.dataTransfer.files);
    if (!list.length) return;
    if (importing.value || studio.value?.busy || binding.value) return notify(msg('workbench.busy'));
    if (list.some(file => /\.(js|ts)$/i.test(file.name))) {
      if (list.length !== 1) return notify(msg('studio.dropScript'));
      return studio.value?.importScript(list[0], parent);
    }
    if (list.length === 1 && /\.jsonc?$/i.test(list[0].name)) {
      const file = list[0];
      if (file.size <= 4 * 1024 * 1024 && /"tiers"\s*:/.test(await file.text()))
        return importFiles(list,parent,'trade');
    } else if (list.length === 1 && unsupportedDrop(list[0])) {
      const issue = msg('errors.file', { path: list[0].name, reason: msg('assets.supported') });
      return notify(msg('errors.multiple', { issues: [issue] }));
    }
    return importFiles(list, parent);
  }
  provide(textureImport, async (file,folder) => {
    const doc=current.value, revision=doc?.revision;
    if (!doc || doc.external || doc.readOnly) throw failure('studio.reselect');
    const kind=folder==='model'||isMotion(folder)?folder:'texture';
    const path=await importFiles([file],selectedDestination(),kind,folder);
    await nextTick();
    if (!path || doc!==current.value || revision!==doc.revision || doc.external) throw failure('studio.reselect');
    if (!catalog.value.objects.some(o=>o.path===path && o.kind===kind && !o.issue)) throw failure('studio.dropTexture');
    return path;
  });
  async function importFiles(list: File[], parent?: string, kind?: Asset | 'trade' | 'entity', fromPicker?:ImportDestination): Promise<string|void> {
    if (!list.length) return;
    if (importing.value || studio.value?.busy || binding.value) {
      if (fromPicker) throw failure('workbench.busy');
      return notify(msg('workbench.busy'));
    }
    // Keep a single destination for the whole batch, including imports that open a dialog.
    const target = parent ?? selectedDestination();
    if (kind === 'trade') {
      if (list.length !== 1) return notify(msg('trade.importSize'));
      return studio.value?.importTrade(list[0], target);
    }
    importing.value = true;
    const errors: Message[] = [];
    let last = '';
    try {
      const group = !kind || kind==='entity' ? await inspectGroup(list) :
        {assets:list,sidecars:[],entities:[],textures:new Set<string>(),models:new Set<string>(),owners:[]};
      if (kind==='entity' && !group.entities.length && !group.sidecars.length) throw failure('mob.pair');
      for (const file of group.sidecars) {
        try {
          const appearance = new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
          await window.desktop.importAsset(props.session,{name:file.name,appearance});
          await refresh();
        } catch (reason) { errors.push(msg('errors.file',{path:file.name,reason:errorMessage(reason)})); }
      }
      const batch=group.assets.length>1?crypto.randomUUID():undefined;
      const pending:AssetOffer[]=[];
      let encoded=0;
      async function flush():Promise<boolean>{
        if(!pending.length)return true;
        const offers=pending.splice(0);
        encoded=0;
        try {
          const results=await window.desktop.importAssets(props.session,offers);
          const added:string[]=[];
          for(const [i,row]of results.entries()){
            if('path' in row)added.push(row.path);
            else errors.push(msg('errors.file',{path:offers[i].input.name,reason:row.error}));
          }
          if(added.length){
            last=added[added.length-1];
            await refresh();
            for(const path of added)warm(path);
          }
          return true;
        }catch(reason){
          // A shared baseline or transaction failed. No member may be
          // retried against an implicit new revision.
          for(const {input}of offers)errors.push(msg('errors.file',{path:input.name,reason:errorMessage(reason)}));
          return false;
        }
      }
      for (const file of group.assets) {
        try {
          const explicit = kind==='entity' ? undefined : kind;
          const source = await inspectFile(file, explicit, fromPicker ? [] : [...catalog.value.objects,...group.owners], group.textures);
          if (!source.nativeTexture && source.options.kind==='texture') {
            if(fromPicker&&!isMotion(fromPicker))source.options.folder=fromPicker;
            else if(target==='entity'||(!['item','block'].includes(target??'')&&group.models.has(source.stem)))source.options.folder='entity';
          }
          if (explicit && source.options.kind !== explicit) throw failure('assets.selectFile', { kind: msg(`kind.${explicit}`) });
          const named=source.needsPack || (!fromPicker && explicit && isMotion(explicit) && list.length===1);
          if(named&&pending.length&&!await flush())break;
          const label=named ? await studio.value?.importMotion(source) : undefined;
          if (named && label===undefined) continue;
          const pack = plugin(source.options.kind).pack!;
          const prefix = catalog.value.roots[pack];
          if (prefix === undefined) throw failure(pack === 'bp' ? 'studio.noBehavior' : 'studio.noResources');
          const importsHash=catalog.value.importsHash;
          const base = source.nativeTexture ? source.stem : (/[a-z0-9]/.test(source.stem) ? source.stem : source.options.kind).slice(0, 110);
          source.stem = base;
          const payload = await prepare(source, importsHash);
          if (batch)payload.batch=batch;
          if (label) payload.displayName=label;
          payload.virtualParent = target || undefined;
          if (file.webkitRelativePath) {
            const slash=file.webkitRelativePath.lastIndexOf('/');
            if (slash>0) payload.virtualFolder=file.webkitRelativePath.slice(0,slash);
          }
          const bytes=payload.data.length+(payload.original?.length??0);
          if(pending.length&&(pending.length===maxImportGroup||encoded+bytes>maxImportEncoded||
              pending[0].input.importsHash!==importsHash)){
            if(!await flush())break;
            payload.importsHash=catalog.value.importsHash;
          }
          if(batch&&!named&&bytes<=maxImportEncoded){
            pending.push({input:payload,autoName:!source.nativeTexture});
            encoded+=bytes;
            continue;
          }
          const {objects,imports}=catalog.value;
          const occupied=new Set([...objects.map(o=>o.path),...Object.keys(imports)].map(p=>p.toLowerCase()));
          let n=1;
          while(occupied.has((prefix+assetPath(payload.options,payload.stem,file.name)).toLowerCase())){
            if(source.nativeTexture)throw failure('assets.pathConflict',{path:prefix+assetPath(payload.options,payload.stem,file.name)});
            payload.stem=base+'_'+ ++n;
          }
          last = await window.desktop.importAsset(props.session, payload);
          // The next write must use the new imports.json fingerprint.
          await refresh();
          warm(last);
        } catch (reason) {
          if (fromPicker) throw failure('errors.file', { path:file.name, reason:errorMessage(reason) });
          errors.push(msg('errors.file', { path: file.name, reason: errorMessage(reason) }));
        }
      }
      if (pending.length) await flush();
      if (last && !fromPicker) await openObject(last,/\.png$/i.test(last)||catalog.value.objects.some(o=>o.path===last && o.kind==='model'));
      if (errors.length) notify(msg('errors.multiple', { issues: errors }));
      if (group.entities.length) await studio.value?.importEntity(group.entities, target);
      if (fromPicker && !errors.length) return last;
    } catch (reason) {
      if (fromPicker) throw reason;
      notify(errorMessage(reason));
    } finally { importing.value = false; }
  }
  function dragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    const { parent } = dropTarget(event);
    const names = [props.project.name];
    let id = parent;
    while (id) {
      const folder = catalog.value.tree.folders.find(dir => dir.id === id);
      if (!folder) break;
      names.splice(1, 0, folderLabel(folder));
      id = folder.parent;
    }
    dropFolder.value = names.join(' / ');
    dragging.value = true;
  }
  function showSource() {
    if (!current.value) return;
    clearInspection();
    current.value.sourceMode = true;
    nextTick(focus);
  }
  return { failedBinding, bindingWrite, studio, sections, previews, pngHash, catalog, picking, binding, dragging, dropFolder, importing, previewGeneration, entry, visual, parsed,
    inspected, inspectedPath, inspectedResource, inspectedResourcePath, assetDisk, assetRevision, assetError, clearInspection, reimport,
    item, model, textures, canBind, iconPath, png, imageIssue, problems, changeName, property, bindSlot, bindAnimation, pick, models, pickerSlot, chooseAsset, pendingModel, openObject, ready, drop, dragOver, importFiles, showSource };
}
