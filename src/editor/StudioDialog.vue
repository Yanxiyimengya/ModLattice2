<script setup lang="ts">
import { projectFolders, folderLabel } from './libraryTree';
import { makeProvider } from './resources/selection';
import ResourceField from './resources/ResourceField.vue';
import { t, msg, display, failure, type Text } from '../../electron/i18n';
import { computed, nextTick, reactive, ref, shallowRef, watch, onBeforeUnmount } from 'vue';
import { presets as mobPresets, root as mobRoot, client, spawn, vanillaIdentifier, type SideFile } from '../../electron/platforms/bedrock/entities/schema';
import { platformOptions } from './platformOptions';
import { LSegmentedControl, LButton, LCheckbox, LDialog, LIcon, LInput, LSelect, LSwitch, LTooltip } from 'lattice-ui';
import { standalone,type Scope, fabricApi, loaders, loaderVersions, sharedPreset, validModId, type ItemTarget } from '../../electron/application/itemTargets';
import {oldItem,overrideDecision,stockItems,stockItem,stockPath} from '../../electron/platforms/bedrock/items/overrides';
import { isController, isMotion, assetPath, plugin, resourceJson, targetContext, validAnimationId, validControllerId, validId, validNamespace, validStem, validTableStem, versions, type Asset, type Catalog,
  type CreateInput, type Entry } from '../../electron/platforms/bedrock/bedrock';
import { errorMessage, versionLabel, type Project } from '../start/projects';
import { settings } from './settings';
import { fileStem, normalizeStem, type Source } from './imports';
import type { Document } from './documents';
import { hasGameName, resourceDecision } from '../../electron/platforms/bedrock/compatibility/resources';
import { itemPresets, armorPieces } from '../../electron/platforms/bedrock/items/presets';
import { recipeOptions } from '../../electron/platforms/bedrock/recipes/presets';
import { motionKind } from '../../electron/platforms/bedrock/animation/classify';
import NativeCreate from './native/NativeCreate.vue';
import {isNative,type Family,type NativeKind} from '../../electron/platforms/bedrock/native/registry';
import PackageMatrix from './native/PackageMatrix.vue';
import PackageContents from './native/PackageContents.vue';
import type {PackCheck,PackIssue,PackageOutput,PackageRequest} from '../../electron/platforms/bedrock/compatibility/report';

const props = defineProps<{
  platformFilter?:Scope|''; session: string; project: Project; catalog: Catalog; catalogState?: { issue?: Text }; files: Document[];
  entries:{path:string;folder:boolean}[];
  ready: (path: string, previous?: string) => Promise<void>; refresh: () => Promise<unknown>;
}>();
const emit = defineEmits<{ notify: [message: Text];locate: [issue:PackIssue];problem:[message?:Text];review:[report?:PackCheck] }>();
type Mode = 'create' | 'move' | 'export' | 'motionImport';
const mode = ref<Mode>('create');
const opened = ref(false);
const busy = ref(false);
const native=ref<InstanceType<typeof NativeCreate>>();
const writing=computed(()=>busy.value || !!native.value?.busy);
function newNative(kind:Family|NativeKind|'import',folder?:string,target?:string,fog?:string,biomeTag?:string) {
  return native.value?.show(kind,folder,target,fog,biomeTag);
}
const error = ref<Text>('');
watch(error,message=>emit('problem',message||undefined),{flush:'sync'});
const target = ref('');
const resourceName = ref('');
const selectedId = ref('');
const motion = shallowRef<Source>();
const pack = ref<''|'rp'|'bp'>('');
const packOptions = computed(() => [
  {value:'' as const,label:t('assets.choosePack'),disabled:true},
  ...(['rp','bp'] as const).map(value=>({
    value, disabled:props.catalog.roots[value]===undefined,
    label:value.toUpperCase()+' / '+plugin(motionKind(isController(motion.value?.options.kind),value)).label,
  })),
]);
let finish: ((name?:string)=>void) | undefined;
function cancelImport() { finish?.(); finish=undefined; motion.value=undefined; }
watch(opened,open=>{ if(!open) cancelImport(); },{flush:'sync'});
onBeforeUnmount(cancelImport);
function importMotion(source:Source) {
  if (busy.value || opened.value) throw failure('workbench.busy');
  motion.value=source;
  pack.value='';
  selectedId.value=source.choices[0] || '';
  resourceName.value=fileStem(source.file.name).slice(0,80);
  show('motionImport');
  return new Promise<string|undefined>(resolve=>{finish=resolve;});
}
const form = ref<HTMLElement>();
const picker = ref<HTMLInputElement>();
const create = reactive<CreateInput>({ kind: 'item', id: '', name: '', language: 'js' });
const creationScope=ref<Scope>('bedrock');
const shareable=computed(()=>create.kind==='item' && create.source===undefined && !overriding.value &&
  props.catalog.commonItems!==undefined && sharedPreset(create.itemPreset));
const scoped=computed(()=>shareable.value||props.catalog.platforms!==undefined&&create.source===undefined&&
  ['block','entity','trade','loot','recipe','particle','biome','dimension','script'].includes(create.kind));
const shared=computed(()=>scoped.value&&creationScope.value!=='bedrock');
const multi=ref(false);
const targetLabels={bedrock:'Bedrock',fabric:'Fabric '+loaderVersions.fabric,forge:'Forge '+loaderVersions.forge,neoforge:'NeoForge '+loaderVersions.neoforge};
const enabled=reactive<Record<ItemTarget,boolean>>({bedrock:true,fabric:true,forge:true,neoforge:true});
const available=(key:ItemTarget)=>key==='bedrock'||!props.catalog.platforms||props.catalog.platforms.some(r=>
  standalone(r.kind)&&r.scope!=='bedrock'&&(!r.loaders||r.loaders.includes(key)));
const selected=computed(()=> (['bedrock',...loaders] as ItemTarget[]).filter(key=>enabled[key]&&available(key)));
const hasTargets=computed(()=>!!props.catalog.platforms?.some(r=>standalone(r.kind)&&r.scope!=='bedrock')||!!props.catalog.commonItems?.length);
const batch=computed(()=>multi.value && hasTargets.value);
const batchResult=shallowRef<Awaited<ReturnType<typeof window.desktop.exportItems>>>();
watch([target,selected,multi,()=>props.catalog],()=>{ batchResult.value=undefined; });
const namespace = ref('');
const animation = computed(() => isMotion(create.kind));
const controller = computed(() => isController(create.kind));
const isTable = computed(() => create.kind === 'loot' || create.kind === 'trade');
const copying = ref(false);
const overrideMode=ref(false),overrideId=ref(''),overrideFile=ref<HTMLInputElement>();
const overrideText=shallowRef<string>(),readingOverride=ref(false);
const overriding=computed(()=>create.kind==='item' && overrideMode.value);
const sample=computed(()=>overriding.value?stockItem(props.project,overrideId.value):undefined);
const overrideProvider=computed(()=>makeProvider(stockItems(props.project).map(s=>({
  id:s.name,name:s.name,type:s.format,aliases:[s.canonical],kind:'item',origin:'vanilla' as const,
}))));
watch([overrideMode,overrideId],()=>{overrideText.value=undefined;error.value='';});
async function importOverride(event:Event) {
  const input=event.target as HTMLInputElement,file=input.files?.[0],id=overrideId.value;
  if (!file) return;
  input.value='';
  readingOverride.value=true;
  try {
    if (file.size>524288) throw failure('native.overrideMismatch',{id});
    const text=await file.text();
    if (id!==overrideId.value || !overriding.value) return;
    if (resourceJson(text)?.['minecraft:item']?.description?.identifier!==id) throw failure('native.overrideMismatch',{id});
    overrideText.value=text;
    error.value='';
  } catch (e) {overrideText.value=undefined;error.value=errorMessage(e);}
  finally {readingOverride.value=false;}
}
const identifier = computed(() => overriding.value?overrideId.value:create.kind === 'script' || isTable.value ? create.id :
  create.kind === 'model' ? 'geometry.'+namespace.value+'.'+create.id : animation.value
  ? (controller.value ? 'controller.animation.' : 'animation.') + namespace.value + '.' + create.id : namespace.value + ':' + create.id);
const recipePresets = computed(() => recipeOptions(props.project).map(({value,decision})=>({
  value, disabled:!decision.allowed||shared.value&&value!=='shaped'&&value!=='shapeless', label:t(('recipe.'+value) as 'recipe.shaped') + (!decision.allowed ? ' / '+display(decision.reason!) : '')
})));
const vanillaImport=computed(()=>create.kind==='entity'&&!!create.source&&vanillaIdentifier(identifier.value));
const armorBlocked=computed(()=>create.kind==='item'&&create.itemPreset==='armor'&&create.armorKit&&props.files.some(doc=>
  doc.path===props.catalog.roots.rp+'textures/item_texture.json'&&(doc.dirty||doc.saving||doc.external)));
const sharedNamespaceIssue=computed(()=>{
  if(!shared.value)return '';
  const expected=props.project.namespace||'studio';
  if(!validModId(expected))return t('studio.sharedNamespace');
  return namespace.value===expected?'':t('studio.useNamespace',{namespace:expected});
});
const problem = computed(() => {
  if(sharedNamespaceIssue.value)return sharedNamespaceIssue.value;
  if(shared.value && shareable.value && pending.value)return t('studio.saveRelated');
  if(armorBlocked.value)return t('studio.saveAtlas');
  const gate = resourceDecision(props.project,create.kind);
  if (!gate.allowed) return display(gate.reason!);
  if (create.kind==='recipe') {
    if(shared.value&&create.recipe!=='shaped'&&create.recipe!=='shapeless')return t('studio.recipeType');
    const choice = recipeOptions(props.project).find(p=>p.value===create.recipe);
    if (!choice?.decision.allowed) return choice ? display(choice.decision.reason!) : t('errors.contentType');
  }
  if (isTable.value) {
    if (!create.id) return '';
    if (!validTableStem(create.id)) return t(create.kind === 'trade' ? 'trade.invalidPath' : 'loot.invalidPath');
    const file = props.catalog.roots.bp + plugin(create.kind).directory + '/' + create.id + '.json';
    return props.catalog.objects.some(e => e.path.toLowerCase() === file.toLowerCase()) ? t('studio.duplicate') : '';
  }
  if (overriding.value) {
    if (!identifier.value) return '';
    const allowed=overrideDecision(props.project,identifier.value);
    if (!allowed.allowed) return display(allowed.reason!);
  } else if (create.kind !== 'script' && !vanillaImport.value && !validNamespace(namespace.value)) return t('studio.namespaceError');
  if (!overriding.value && !create.id) return '';
  if (controller.value && (!validControllerId(identifier.value) || !validStem(namespace.value + '.' + create.id))) return t('ac.invalidId');
  if (animation.value && !controller.value && (!validAnimationId(identifier.value) || !validStem(namespace.value + '.' + create.id))) return t('assets.invalidAnimationId');
  if (create.kind === 'model' && !validStem(namespace.value + '.' + create.id)) return t('studio.idError');
  if (!overriding.value && (!validStem(create.id) || (!animation.value && create.kind !== 'model' && create.kind !== 'script' && !vanillaImport.value && !validId(identifier.value)))) return t('studio.idError');
  const particle = create.kind === 'particle';
  const suffix = create.kind === 'script' ? '.' + create.language : particle ? '.particle.json' : '.json';
  const file = sample.value ? props.catalog.roots.bp+stockPath(sample.value) : isMotion(create.kind) || create.kind === 'model'
    ? props.catalog.roots[plugin(create.kind).pack!] + assetPath({ kind: create.kind, folder: create.kind==='model'?'entity':'' }, namespace.value + '.' + create.id, '')
    : (particle ? props.catalog.roots.rp : props.catalog.roots.bp) + plugin(create.kind).directory + '/' + identifier.value.replace(':','_') + suffix;
  if (props.catalog.objects.some(o => o.kind === create.kind && (o.id === identifier.value || (o.animations ?? o.controllers ?? o.geometry)?.includes(identifier.value)
    || o.path.toLowerCase() === file.toLowerCase())) || Object.hasOwn(props.catalog.imports, file)) return t('studio.duplicate');
  if (create.kind !== 'script' && props.files.some(doc => {
    if (!doc.dirty || !doc.revision || !doc.model || !props.catalog.objects.some(o => o.kind === create.kind && o.path === doc.path)) return false;
    try {
      const data = resourceJson(doc.model.getValue());
      if (create.kind === 'model') return data['minecraft:geometry']?.some((g: {description?:{identifier?:string}}) => g.description?.identifier === identifier.value);
      if (animation.value) return Object.hasOwn((controller.value ? data.animation_controllers : data.animations) ?? {}, identifier.value);
      const key = particle ? 'particle_effect' : create.kind === 'recipe' ? Object.keys(data).find(k => k.startsWith('minecraft:recipe_')) : 'minecraft:' + create.kind;
      return key && data[key]?.description?.identifier === identifier.value;
    } catch { return false; }
  })) return t('studio.duplicateDraft');
  return '';
});
const namespaceIssue=computed(()=>sharedNamespaceIssue.value||(!vanillaImport.value&&!validNamespace(namespace.value)?t('studio.namespaceError'):''));
const identifierIssue=computed(()=>{
  if(!create.id||overriding.value)return '';
  if(isTable.value)return problem.value;
  if(create.kind!=='script'&&namespaceIssue.value)return '';
  if(!validStem(create.id))return t('studio.idError');
  if(armorBlocked.value||!resourceDecision(props.project,create.kind).allowed)return '';
  if(create.kind==='recipe'&&!recipeOptions(props.project).find(p=>p.value===create.recipe)?.decision.allowed)return '';
  return problem.value;
});
watch([()=>create.id,namespace,()=>create.kind,()=>create.recipe,()=>create.recipeExample,creationScope],()=>{
  if(opened.value&&mode.value==='create'&&!busy.value)error.value='';
});
const existing = shallowRef<{ path: string; hash: string; kind: Asset | 'particle' }>();
const stem = ref('');
const folder = ref('');
let importsHash: string | null = null;
let atlasHash: string | null = null;
let terrainHash: string | null = null;
const title = computed(() => ({
  create: copying.value ? t('loot.duplicate') : create.source === undefined ? t('studio.new', { kind: plugin(create.kind).label }) : t('studio.import', { kind: plugin(create.kind).label }),
  motionImport:motion.value?.needsPack?t('assets.choosePack'):motion.value?t('studio.import',{kind:plugin(motion.value.options.kind).label}):'',
  move: t('studio.move'), export: t('commands.export'),
})[mode.value]);
const languageOptions = [{ label: 'JavaScript', value: 'js' as const }, { label: 'TypeScript', value: 'ts' as const }];
const targetOptions = versions.map(value => ({ label: value, value }));
const exportProfile = computed(()=>targetContext({...props.project,version:target.value}));
const pending = computed(() => props.files.some(doc => doc.dirty || doc.saving || doc.external));
const packPending = computed(() => !!props.catalogState || pending.value);
const report = shallowRef<PackCheck>();
let packEpoch = 0;
let reviewing = false;
let invalidated = false;
function setReviewing(active:boolean) { reviewing=busy.value=active; }
watch(report,value=>emit('review',value),{flush:'sync'});
const output=ref<PackageOutput|'embedded'|'linked'>('auto');
const embeddedId=ref('');
const extracting=computed(()=>output.value==='embedded'||output.value==='linked');
const worldMembers=computed(()=>props.catalog.worldPacks??[]);
const eligible=computed(()=>worldMembers.value.filter(p=>output.value!=='linked'||p.role==='behavior'&&p.partner));
const memberOptions=computed(()=>eligible.value.map(p=>{
  const peer=output.value==='linked' && worldMembers.value.find(q=>q.id===p.partner);
  const name=(row:typeof p)=>row.prefix.split('/')[1];
  return {value:p.id,label:(peer?name(p)+' + '+name(peer):t(p.role==='behavior'?'native.outBp':'native.outRp')+' / '+name(p))+
    (p.version?' / '+p.version:'')+' / '+p.id.slice(0,8)};
}));
const member=computed(()=>eligible.value.find(p=>p.id===embeddedId.value));
const request=computed<PackageRequest>(()=>{
  if (output.value!=='embedded' && output.value!=='linked') return output.value;
  return {output:output.value==='linked'?'addon':member.value?.role??'behavior',packId:member.value?.id??''};
});
watch(output,()=>{
  if (!extracting.value) embeddedId.value='';
  else if (!member.value) embeddedId.value=eligible.value[0]?.id??'';
});
const outputOptions=computed(()=>{
  const {bp,rp,world}=props.catalog.roots;
  const both=bp!==undefined && rp!==undefined && bp!==rp;
  const template=world && props.entries.some(e=>!e.folder && e.path==='manifest.json');
  const auto=world? t(template?'native.outTemplate':'native.outWorld')+(template?' (.mctemplate)':' (.mcworld)'):
    t(both?'native.outPair':bp!==undefined?'native.outBehavior':rp!==undefined?'native.outResource':'native.outKeep');
  return [{value:'auto',label:auto},...both?
    [{value:'behavior',label:t('native.outBehavior')},{value:'resource',label:t('native.outResource')}]:
    !template && (world || bp!==undefined || rp!==undefined)?[
      {value:'addon',label:t('native.outBundle')},
      ...world?[{value:'template',label:t('native.outMakeTemplate')}]:[],
    ]:[],...world?[{value:'randomTemplate',label:t('native.outRandomTemplate')}]:[],
    ...worldMembers.value.length?[{value:'embedded',label:t('native.worldExtract')}]:[],
    ...worldMembers.value.some(m=>m.partner)?[{value:'linked',label:t('native.worldExtractPair')}]:[]];
});
const reportFiles=computed(()=>new Set(props.entries.filter(f=>!f.folder && /\.(jsonc?|[cm]?js|ts|mcfunction|mcstructure)$/i.test(f.path)).map(f=>f.path)));
async function locateIssue(issue:PackIssue) {
  if (!reportFiles.value.has(issue.path) || busy.value) return;
  opened.value=false;
  await nextTick();
  emit('locate',issue);
}
watch([target,request,()=>props.session],()=>{
  if (mode.value==='export') resetPack();
},{flush:'sync'});
watch([pending,()=>props.catalog,()=>props.catalogState],()=>{
  if (mode.value!=='export') return;
  const stale=opened.value && (reviewing || !!report.value || invalidated);
  resetPack();
  invalidated=stale;
  if (stale && !packPending.value) error.value=msg('native.outputChanged');
},{flush:'sync'});
watch(opened,open=>{ if(!open) ++packEpoch; },{flush:'sync'});
onBeforeUnmount(()=>{++packEpoch;});
const itemRoot = computed(() => props.catalog.roots[existing.value && plugin(existing.value.kind).pack === 'bp' ? 'bp' : 'rp'] ?? '');
function show(value: Mode) {
  error.value = '';
  mode.value = value;
  opened.value = true;
  importsHash = props.catalog.importsHash;
  atlasHash = props.catalog.atlasHash;
  terrainHash = props.catalog.terrainHash ?? null;
  nextTick(() => {
    const field = form.value?.querySelector<HTMLInputElement>('input:not([disabled])');
    if (field?.type === 'text') {
      field.focus();
      field.select();
    }
  });
}
const destinations=computed(()=>{
  const folders=projectFolders(props.catalog);
  const byId=new Map(folders.map(f=>[f.id,f]));
  return [{value:'',label:props.project.name},...folders.map(f=>{
    const labels=[folderLabel(f)];
    for(let parent=byId.get(f.parent);parent;parent=byId.get(parent.parent)) labels.unshift(folderLabel(parent));
    return {value:f.id,label:labels.join(' / ')};
  })];
});
const playOnBind=ref(false),bindingController=ref(false);
let onCreated: ((path:string,play:boolean)=>Promise<void>)|undefined;
function newObject(kind: CreateInput['kind'], virtualParent?: string, script?: { name: string; text: string },
    afterCreate?: (path:string,play:boolean)=>Promise<void>, suggestedId='') {
  if (isNative(kind)) return newNative(kind,virtualParent);
  onCreated = afterCreate;
  bindingController.value=!!afterCreate&&isController(kind);
  playOnBind.value=bindingController.value;
  overrideMode.value=false;
  creationScope.value=props.platformFilter||props.project.defaultScope||'common';
  overrideId.value=kind==='item'?stockItems(props.project).find(s=>overrideDecision(props.project,s.name).allowed &&
    !props.catalog.objects.some(o=>o.kind==='item' && o.id===s.name))?.name??'':'';
  overrideText.value=undefined;
  copying.value = false;
  namespace.value = props.project.namespace || 'studio';
  if (isMotion(kind)) namespace.value = namespace.value.replaceAll('-', '_').replace(/\.+/g, '.').replace(/\.$/, '');
  Object.assign(create, {
    armorKit:kind==='item'&&props.catalog.roots.rp!==undefined, itemPreset:kind==='item'?'plain':undefined, armorPiece:kind==='item'?'helmet':undefined,
    kind, virtualParent, entityPreset:undefined,entityFiles:undefined,withClient:false,
    recipe: kind === 'recipe' ? 'shaped' : undefined, recipeExample:false,
    id: script ? normalizeStem(script.name) : kind === 'script' ? 'main' : suggestedId,
    name: '', language: script?.name.toLowerCase().endsWith('.ts') ? 'ts' : 'js', source: script?.text,
  });
  show('create');
  if (!script && kind !== 'script') nextTick(() => {
    form.value?.querySelector<HTMLInputElement>('[data-resource-id] input')?.focus();
  });
}
let scriptFolder: string | undefined;
function pickScript(parent?: string) {
  scriptFolder = parent;
  if (busy.value) return;
  picker.value!.value = '';
  picker.value!.click();
}
async function importScript(file: File, parent?: string) {
  if (busy.value || opened.value) return;
  busy.value = true;
  try {
    if (props.catalog.roots.bp === undefined) throw failure('studio.noBehavior');
    if (!/\.(js|ts)$/i.test(file.name) || file.size > 4 * 1024 * 1024) throw failure('studio.scriptSize');
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
    newObject('script', parent, { name: file.name, text });
  } catch (reason) { emit('notify', errorMessage(reason)); }
  finally { busy.value = false; }
}
async function importEntity(files:File[],parent?:string){
  if(busy.value||opened.value)return;
  busy.value=true;
  try {
    if(!files.length||files.length>3||files.some(f=>f.size>4194304||!/\.json$/i.test(f.name)))throw failure('mob.pair');
    const sources:Partial<Record<'bp'|SideFile,string>>={};
    let id='';
    for(const file of files){
      const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
      const doc=resourceJson(text);
      const keys=[mobRoot,client,spawn].filter(k=>doc?.[k]?.description?.identifier);
      if(keys.length!==1)throw failure('mob.pair');
      const key=keys[0],kind=key===mobRoot?'bp':key===client?'client':'spawn';
      const next=doc[key].description.identifier;
      if((!validId(next)&&!vanillaIdentifier(next))||sources[kind]!==undefined||id&&id!==next)throw failure('mob.pair');
      id=next;sources[kind]=text;
    }
    const {bp,...rest}=sources;
    if(!bp)throw failure('mob.pair');
    if(rest.client&&props.catalog.roots.rp===undefined)throw failure('studio.noResources');
    newObject('entity',parent,{name:files[0].name,text:bp});
    [namespace.value,create.id]=id.split(':');
    create.entityFiles=rest;
  }catch(reason){emit('notify',errorMessage(reason));}
  finally{busy.value=false;}
}
async function importTrade(file: File, parent?: string) {
  if (busy.value || opened.value) return;
  busy.value = true;
  try {
    if (!/\.jsonc?$/i.test(file.name) || file.size > 4 * 1024 * 1024) throw failure('trade.importSize');
    const text = new TextDecoder('utf-8',{ fatal:true }).decode(await file.arrayBuffer());
    newObject('trade',parent,{ name:file.name,text });
  } catch (reason) { emit('notify',errorMessage(reason)); }
  finally { busy.value = false; }
}
function copyTrade(entry: Entry, text: string, parent?: string) {
  newObject('trade',parent,{ name:entry.path,text });
  copying.value = true;
  const stem = entry.id?.slice('trading/'.length,-5) ?? create.id;
  create.id = stem + '_copy';
}
function editAsset(entry: Entry, hash: string) {
  existing.value = { path: entry.path, hash, kind: entry.kind as Asset | 'particle' };
  stem.value = fileStem(entry.path);
  folder.value = entry.path.slice(itemRoot.value.length).split('/').slice(1, -1).join('/');
  show('move');
}
function resetPack() {
  ++packEpoch;
  invalidated=false;
  report.value=undefined;
  error.value='';
}
async function selectPack(row:PackCheck) {
  if (packPending.value) return;
  target.value=row.target;
  const epoch=packEpoch;
  await nextTick();
  if (opened.value && !packPending.value && epoch===packEpoch) {
    error.value='';
    report.value=row;
  }
}
function exportDialog() {
  const scope=props.project.defaultScope??'common';
  multi.value=hasTargets.value&&scope!=='bedrock';
  batchResult.value=undefined;
  for(const key of Object.keys(enabled) as ItemTarget[])enabled[key]=available(key);
  if(scope==='java'&&multi.value)enabled.bedrock=false;
  output.value='auto';
  resetPack();
  target.value = settings.exportVersion || props.project.version;
  show('export');
}
async function checkPack() {
  if (busy.value || packPending.value || !exportProfile.value.known) return;
  resetPack();
  const epoch=packEpoch;
  setReviewing(true);
  try {
    const result=await window.desktop.checkPackage(props.session,target.value,true,request.value);
    if (epoch===packEpoch) report.value=result;
  } catch (reason) {
    if (epoch===packEpoch) error.value=errorMessage(reason);
  } finally {setReviewing(false);}
}
async function submit() {
  if (busy.value || mode.value==='export' && props.catalogState) return;
  busy.value = true;
  error.value = '';
  try {
    const api = window.desktop;
    const id = props.session;
    const old = existing.value;
    if (mode.value === 'motionImport' && motion.value) {
      if (motion.value.needsPack) {
        if (!pack.value) throw failure('assets.choosePack');
        motion.value.options.kind=motionKind(isController(motion.value.options.kind),pack.value);
      }
      if (motion.value.choices.length>1) motion.value.options.preview=selectedId.value;
      finish?.(resourceName.value.trim());
    } else if (mode.value === 'export') {
      if (pending.value) throw failure('studio.saveAll');
      if(batch.value){
        if(!selected.value.length)throw failure('studio.sharedTargetsEmpty');
        batchResult.value=await api.exportItems(id,target.value,selected.value);
        return;
      }
      const path = await api.exportPackage(id, target.value,request.value,report.value?.hash);
      if (!path) return;
      emit('notify', msg('studio.written', { path }));
    } else if (mode.value === 'create') {
      if (problem.value) throw new Error(problem.value);
      if (!overriding.value && ['item','block','entity'].includes(create.kind) && props.files.some(f =>
        /(^|\/)texts\//.test(f.path) && (f.saving || f.dirty || f.external))) throw failure('studio.saveTable');
      const path = await api.createContent(id, overriding.value ? {kind:'item',id:identifier.value,language:'js',name:'',
        virtualParent:create.virtualParent,overrideItem:true,source:overrideText.value}
        : { ...create, ...(scoped.value?{creationScope:creationScope.value}:{}),
          armorKit:create.itemPreset==='armor'&&create.armorKit, entityFiles:create.entityFiles?{...create.entityFiles}:undefined, id: identifier.value });
      // The modal otherwise owns focus while Monaco opens the new document.
      opened.value = false;
      await nextTick();
      const done=onCreated;
      onCreated=undefined;
      if(done)await done(path,playOnBind.value);
      else await props.ready(path);
    } else if (old) {
      if (pending.value) throw failure('studio.saveRelated');
      const dest = itemRoot.value + assetPath({ folder: folder.value, kind: old.kind }, stem.value, old.path);
      await api.changeAsset(id, old.path, old.hash, dest, importsHash, atlasHash, terrainHash);
      await props.ready(dest, old.path);
    }
    opened.value = false;
  } catch (reason) { error.value = errorMessage(reason); }
  finally { busy.value = false; }
}
defineExpose({ newObject,newNative, importMotion, pickScript, importScript, importEntity, importTrade, copyTrade, editAsset, exportDialog, busy:writing });
</script>

<template>
  <NativeCreate ref="native" :session="session" :project="project" :catalog="catalog" :files="files" :ready="ready" :platform-filter="platformFilter"/>
  <input ref="picker" hidden type="file" accept=".js,.ts" @change="picker?.files?.[0] && importScript(picker.files[0], scriptFolder)"/>
  <LDialog v-model="opened" class="studio-dialog" :class="{'export-dialog':mode==='export'}" :title="title" :close-on-backdrop="false">
    <form ref="form" @submit.prevent="submit">
      <template v-if="mode === 'motionImport'">
        <template v-if="motion?.needsPack">
          <p>{{ t('assets.ambiguous') }}</p>
          <LSelect data-motion-pack v-model="pack" :label="t('assets.choosePack')" :options="packOptions"/>
        </template>
        <label>{{ t('ac.label') }}<LInput v-model="resourceName" data-motion-name :label="t('ac.label')" :maxlength="80"/></label>
        <label v-if="motion">{{ t('ac.definition') }}
          <LSelect data-motion-primary v-model="selectedId" :label="t('ac.definition')" :options="motion.choices.map(value=>({label:value.split('.').at(-1)+' / '+value,value}))"/>
        </label>
        <p class="clip-id">{{ motion?.file.name ?? existing?.path }}</p>
      </template>
      <template v-else-if="mode === 'create'">
        <LSegmentedControl v-if="scoped" v-model="creationScope" data-create-scope :options="platformOptions()" :label="t('studio.scope.platform')"/>
        <LSwitch v-if="create.kind==='item'" data-override-item v-model="overrideMode" :label="t('native.overrideMode')"/>
        <template v-if="create.kind === 'script'">
          <label>{{ t('studio.scriptName') }}<LInput v-model="create.id" :label="t('studio.scriptName')" :invalid="!!identifierIssue" :title="identifierIssue||undefined"/></label>
          <label><span class="field-head">{{ t('studio.language') }}<LTooltip :text="t('studio.scriptHint')"><LIcon name="info" class="hint-icon"/></LTooltip></span>
            <LSelect v-model="create.language" :label="t('studio.language')" :options="languageOptions" :disabled="create.source !== undefined"/></label>
        </template>
        <template v-else-if="overriding">
          <label>{{ t('native.overrideLookup') }}
            <ResourceField data-override-select :provider="overrideProvider" :label="t('native.overrideLookup')"
              :model-value="overrideId||null" @update:model-value="overrideId=$event??''"/>
          </label>
          <template v-if="sample">
            <p class="clip-id">{{ stockPath(sample) }} / {{ sample.format }}</p>
            <small v-if="sample.canonical && sample.canonical!==sample.name">{{ t('native.overrideCommand',{id:sample.canonical}) }}</small>
            <small>{{ t(oldItem(sample)?'native.overrideLegacy':'native.overrideDefault') }}</small>
            <LButton type="button" icon="folder" :disabled="readingOverride" @click="overrideFile?.click()">{{ t('native.overrideFile') }}</LButton>
            <input ref="overrideFile" type="file" hidden accept=".json" @change="importOverride"/>
            <small>{{ t(overrideText?'native.overrideRead':'native.overrideSource') }}</small>
          </template>
        </template>
        <template v-else-if="isTable">
          <label>{{ t('loot.path') }}<LInput v-model="create.id" data-resource-id :label="t('loot.path')"
                 :placeholder="t(create.kind === 'trade' ? 'trade.pathExample' : 'loot.pathExample')" :invalid="!!identifierIssue" :title="identifierIssue||undefined"/></label>
          <p>{{ t(create.kind === 'trade' ? 'trade.pathPreview' : 'loot.pathPreview', { stem:create.id || '…' }) }}</p>
        </template>
        <template v-else>
          <div class="split-id">
            <label>{{ t('studio.namespace') }}<LInput v-model="namespace" :disabled="create.kind==='entity' && !!create.source" :label="t('studio.namespace')" :invalid="!!namespaceIssue" :title="namespaceIssue||undefined"/></label>
            <b>{{ animation || create.kind==='model' ? '.' : ':' }}</b>
            <label>{{ t('studio.id') }}<LInput v-model="create.id" data-resource-id :disabled="create.kind==='entity' && !!create.source" :label="t('studio.id')" placeholder="crystal" :invalid="!!identifierIssue" :title="identifierIssue||undefined"/></label>
          </div>
          <p v-if="animation || create.kind==='model'" class="clip-id">{{ identifier }}</p>
          <small v-if="vanillaImport">{{ t('mob.override') }}</small>
          <label v-if="animation">{{ t('ac.label') }}<LInput v-model="create.name" data-motion-name :label="t('ac.label')" :maxlength="80" :placeholder="create.id"/></label>
          <LSwitch v-if="bindingController" v-model="playOnBind" data-bind-play :label="t('mob.playController')"/>
          <template v-if="create.kind==='item'">
            <label>{{ t('components.itemPreset') }}
              <LSelect data-item-preset v-model="create.itemPreset!" :label="t('components.itemPreset')"
                :options="itemPresets.map(value=>({value,label:t(`components.${value}`)}))"/>
            </label>
            <template v-if="create.itemPreset==='armor'">
              <label><span class="field-head">{{ t('components.piece') }}
                <LTooltip v-if="catalog.roots.rp!==undefined" :text="t('components.armorHelp')"><LIcon name="info" class="hint-icon"/></LTooltip></span>
                <LSelect data-armor-piece v-model="create.armorPiece!" :label="t('components.piece')"
                  :options="armorPieces.map(value=>({value,label:t(`components.${value}`)}))"/>
              </label>
              <LSwitch v-if="catalog.roots.rp!==undefined" data-armor-kit v-model="create.armorKit!" :label="t('components.armorKit')"/>
            </template>
          </template>
          <label v-if="create.kind==='entity' && !create.source">{{ t('mob.preset') }}
            <LSelect data-mob-preset :label="t('mob.preset')" :model-value="create.entityPreset??'empty'"
              :options="mobPresets.map(value=>({value,label:t(`mob.${value}`)}))"
              @update:model-value="v=>{create.entityPreset=v;create.withClient=v!=='effect'&&v!=='empty'&&catalog.roots.rp!==undefined}"/>
          </label>
          <label v-if="hasGameName(create.kind)">{{ t('library.gameName') }}<LInput v-model="create.name" :label="t('inspector.name')" :placeholder="t('studio.useId')"/></label>
          <div v-if="create.kind==='entity' && catalog.roots.rp!==undefined && !create.entityFiles?.client" class="switch-row">
            <LSwitch data-mob-client v-model="create.withClient!" :label="t('mob.withClient')"/>
            <LTooltip :text="t('mob.fallback')"><LIcon name="info" class="hint-icon"/></LTooltip>
          </div>
          <label v-else-if="create.kind === 'recipe'">{{ t('recipe.type') }}
            <LSelect v-model="create.recipe!" data-recipe-preset :label="t('recipe.type')"
                     :options="recipePresets"/>
          </label>
          <LSwitch v-if="create.kind === 'recipe'" v-model="create.recipeExample!" data-recipe-example :label="t('recipe.example')"/>
        </template>
        <label v-if="!animation && !hasGameName(create.kind)">{{ t('library.editorName') }}
          <LInput data-resource-name v-model="create.name" :label="t('library.editorName')" :maxlength="80" :placeholder="t('library.editorHint')"/>
        </label>
        <label v-if="destinations.length>1 && create.source===undefined">{{ t('studio.destination') }}
          <LSelect data-destination :label="t('studio.destination')" :options="destinations"
            :model-value="create.virtualParent??''" @update:model-value="create.virtualParent=$event"/>
        </label>
      </template>
      <template v-else-if="mode === 'export'">
        <LSwitch v-if="hasTargets" data-multi-export v-model="multi" :disabled="busy"
          :label="t('studio.sharedExport')"/>
        <template v-if="batch">
          <div class="targets">
            <LCheckbox v-for="(label,key) in targetLabels" :key="key" :data-platform="key"
              :title="key==='fabric'?'Fabric API '+fabricApi:undefined"
              v-model="enabled[key]" :disabled="busy||!available(key)" :label="label"/>
          </div>
          <p v-if="!selected.length" role="alert">{{ t('studio.sharedTargetsEmpty') }}</p>
          <section v-if="batchResult" data-batch-result class="pack-report" role="status">
            <strong v-if="batchResult.folder">{{ t('studio.written',{path:batchResult.folder}) }}</strong>
            <code v-for="file in batchResult.files" :key="file">{{file}}</code>
            <p v-for="(issue,i) in batchResult.issues" :key="i" role="alert">{{display(issue)}}</p>
          </section>
        </template>
        <label v-else>{{ t('native.outLabel') }}
          <LSelect data-pack-output v-model="output" :disabled="busy||outputOptions.length===1" :label="t('native.outLabel')" :options="outputOptions"/>
        </label>
        <label v-if="!batch && extracting">{{ t('native.worldExtractSource') }}
          <LSelect data-pack-member v-model="embeddedId" :disabled="busy" :options="memberOptions" :label="t('native.worldExtractSource')"/>
        </label>
        <label v-if="!batch||enabled.bedrock"><span class="field-head">{{ batch?t('studio.bedrockVersion'):t('settings.target') }}
          <LTooltip v-if="!extracting && !catalog.roots.world && output!=='behavior' && output!=='resource' && output!=='template' && output!=='randomTemplate' && catalog.roots.bp!==undefined"
                    :text="t('studio.exportInfo', { version: exportProfile.server || t('common.unverified') })">
            <LIcon name="info" class="hint-icon"/>
          </LTooltip></span>
          <LSelect data-package-target v-model="target" :disabled="busy" :label="t('studio.target')" :options="targetOptions"/></label>
        <template v-if="!batch">
        <p v-if="settings.exportVersion">{{ t('studio.exportPreset', { preset: settings.exportVersion, version: versionLabel(project.version) }) }}</p>
        <p v-if="extracting">{{ t(!member?'native.worldSelectMissing':output==='linked'?'native.worldExtractPairInfo':'native.worldExtractInfo') }}</p>
        <p v-else-if="output==='randomTemplate'" class="hint" data-random-template>{{ t('native.outRandomHint') }}</p>
        <p v-else-if="output==='template'">{{ t('native.outMakeTemplateHint') }}</p>
        <p v-else-if="catalog.roots.world">{{ t('native.outWorldHint') }}</p>
        <p v-else-if="output==='behavior'||output==='resource'">{{ t('native.outSplitHint') }}</p>
        <PackageMatrix v-if="opened" :session="session" :catalog="catalog" :target="target" :output="request" :busy="busy" :pending="packPending"
          @running="setReviewing" @select="selectPack" @reset="resetPack" @failure="error=$event"/>
        </template>
        <p v-if="catalogState?.issue" role="alert">{{ display(catalogState.issue) }}
          <LButton type="button" size="small" data-pack-refresh :disabled="busy" @click="refresh()">{{ t('commands.refresh') }}</LButton>
        </p>
        <p v-else-if="catalogState" role="status">{{ t('ui.loading') }}</p>
        <p v-if="pending" role="alert">{{ t('studio.pending') }}</p>
        <section v-else-if="!batch && report" class="pack-report" :role="report.errors?'alert':'status'">
          <strong v-if="report.errors" class="blocked">{{ t('native.checkErrors',{target:report.target}) }} / {{ t('native.checkBlocked',{count:report.errors}) }}</strong>
          <strong v-else>{{ t('native.checkDone',{target:report.target,extension:report.extension,size:report.bytes.toLocaleString()}) }}</strong>
          <PackageContents :parts="report.contents"/>
          <p :class="{warnings:report.warnings}">{{ t('native.warningCount',{count:report.warnings}) }}</p>
          <ol v-if="report.issues.length">
            <li v-for="(issue,i) in report.issues" :key="i" :data-level="issue.level">
              <div>
                <b :class="issue.level==='error'?'blocked':'warnings'">{{ t(issue.level==='error'?'native.issueError':'native.issueWarning') }}</b>
                <button v-if="reportFiles.has(issue.path)" type="button" :data-issue-open="issue.path" :title="t('native.issueOpen')" @click="locateIssue(issue)"><code>{{ issue.path }}</code></button>
                <code v-else>{{ issue.path }}</code>
              </div>
              <code v-if="issue.field.length || issue.line">{{ issue.line?'L'+issue.line:issue.field.join(' / ') }}</code>
              <span>{{ display(issue.message) }}</span>
            </li>
          </ol>
          <p v-if="report.issues.length<report.warnings+report.errors">{{ t('native.warningExamples',{count:report.issues.length}) }}</p>
        </section>
      </template>
      <template v-else-if="mode === 'move'">
        <label>{{ t('studio.assetName') }}<LInput v-model="stem" :label="t('studio.assetName')"/></label>
        <label>{{ t('studio.folder') }}<LInput v-model="folder" :label="t('studio.folder')"/></label>
        <p>{{ existing?.kind === 'animation' ? t('assets.moveAnimation') : t('studio.updatePaths') }}</p>
      </template>

      <div v-if="error || mode==='create'&&problem" class="dialog-diagnostic" role="alert">
        <LIcon name="alert"/><span>{{ error?display(error):problem }}</span>
      </div>
      <div class="actions-row">
        <LButton v-if="mode==='export'&&!batch" type="button" data-pack-check :disabled="busy||packPending||!exportProfile.known" @click="checkPack">{{ t('native.checkPack') }}</LButton>
        <LButton :disabled="busy" @click="opened = false">{{ t(mode==='export'&&batch&&batchResult?'common.confirm':'common.cancel') }}</LButton>
        <LButton type="submit" variant="primary" :disabled="busy || (motion?.needsPack && !pack) || (mode === 'create' && ((overriding?!sample || readingOverride:!create.id) || !!problem)) || (mode === 'export' && (packPending || (batch ? !selected.length||enabled.bedrock&&!exportProfile.known : !exportProfile.known||!!report?.errors)))">
          {{ busy ? t('studio.busy') : mode === 'create' ? (create.source === undefined || copying ? t('common.create') : t('common.import')) : mode === 'motionImport' ? t('common.import') : mode !== 'export' ? t('common.confirm') : t('studio.checkExport') }}
        </LButton>
      </div>
    </form>
  </LDialog>
</template>

<style scoped>
.split-id { display: grid; grid-template-columns: minmax(0,1fr) auto minmax(0,1.25fr); align-items: end; gap: 9px; }
.split-id b { font: bold 16px/30px var(--l-mono); }
.clip-id { font-family: var(--l-mono); user-select: text; }
.studio-dialog { width: var(--l-dialog-md); }
.studio-dialog.export-dialog { width: var(--l-dialog-lg); }
.targets { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:10px 16px; padding-block:5px; }
.export-dialog .actions-row { position:sticky; bottom:0; flex-wrap:wrap; background:var(--l-popup); padding:6px 0 3px; }
.dialog-diagnostic[role=alert] { display:flex; align-items:flex-start; gap:6px; min-width:0; color:var(--l-danger); font-size:13px; line-height:1.45; }
.dialog-diagnostic .l-icon { width:15px; height:15px; flex:none; margin-top:2px; }
.dialog-diagnostic > span { min-width:0; white-space:normal; overflow-wrap:anywhere; }
.pack-report { font-size:12px; display:grid; gap:4px; user-select:text; min-width:0; }
.pack-report ol { list-style:none; margin:0; padding:0; overflow:auto; max-height:min(32vh,255px); }
.pack-report li { display:grid; gap:4px; padding:8px 0; border-top:1px solid var(--l-line); line-height:1.5; }
.pack-report code { color:var(--l-text-2); font:11px/1.6 var(--l-mono); }
.pack-report .warnings { color:var(--l-accent-amber); }
.pack-report .blocked { color:var(--l-danger); }
.pack-report li { color:var(--l-text); min-width:0; }
.pack-report li > div { display:flex; align-items:baseline; gap:8px; min-width:0; }
.pack-report b { flex-shrink:0; font-size:11px; }
.pack-report button { cursor:pointer; background:none; padding:0; border:0; min-width:0; text-align:left; overflow-wrap:anywhere; }
.pack-report button code { color:var(--l-accent); text-decoration:underline; text-underline-offset:2px; }
.actions-row [data-pack-check] { margin-right:auto; }
form, label:not(.l-switch, .l-check) { display: grid; gap: 12px; overflow-wrap: anywhere; min-width: 0; }
form { grid-template-columns:minmax(0,1fr); overflow:auto; padding: 3px; max-height: calc(100dvh - 105px); }
label:not(.l-switch, .l-check) { gap: 5px; }
form > :is(.l-switch, .l-check) { justify-self: start; }
.switch-row, .field-head { display: flex; align-items: center; gap: 6px; }
.hint-icon { width: 14px; height: 14px; color: var(--l-text-3); cursor: help; }
.hint-icon:hover { color: var(--l-text-2); }
p { color: var(--l-text-2); line-height: 1.65; font-size: 12.5px; }
[role=alert] { color: var(--l-accent-amber); }
.actions-row { display: flex; align-items: center; gap: 10px; }
.actions-row { min-width:0; flex-wrap:wrap; justify-content: end; margin-top: 6px; }
.actions-row .l-button { min-width: 74px; }
</style>
