<script setup lang="ts">
import { t, msg, display, failure, EditorError, type Text } from '../electron/i18n';
import AgentPanel from './agent/AgentPanel.vue';
import {itemCommands} from './extensions';
import { useAgent } from './agent/useAgent';
import ScriptInspector from './editor/ScriptInspector.vue';
import { useInspectorWrites, useProjectSave } from './editor/projectSave';
import type ProjectDialog from './start/ProjectDialog.vue';
import { computed, nextTick, onBeforeUnmount, provide, reactive, ref, shallowRef, toRef, watch } from 'vue';
import type { ActorContext } from './editor/entities/appearance';
import { textureMap } from '../electron/platforms/bedrock/references/textures';
import { LButton, LDialog, LDockLayout, LIcon, LMenu, LTabs, type MenuItem, type Option } from 'lattice-ui';
import { shortcutFor } from './settings/commands';
import type { ProjectInfo, Resource, Theme } from '../electron/api';
import { useProjectActions } from './editor/projectActions';
import { errorMessage, type Project } from './start/projects';
import PixelWorkspace from './editor/pixels/PixelWorkspace.vue';
import PixelInspector from './editor/pixels/PixelInspector.vue';
import { useLayout, type EditorState } from './editor/layout';
import { icons, resourceTitle } from './editor/libraryTree';
import { basename, displayPath, useDocuments, type Document } from './editor/documents';
import { notificationLevel, resourceProblems, useOutput } from './editor/consoleMessages';
import { useLogView } from './editor/logView';
import { providePreviewDiagnostics } from './editor/previewDiagnostics';
import { independentReports, mergeOperations, operationLocation, packageFindings, saveFailures } from './editor/operationDiagnostics';
import { useInspectorFeedback } from './editor/inspectorFeedback';
import { provideFormFeedback } from './editor/formFeedback';
import LogList from './editor/LogList.vue';
import RunTarget from './runtime/RunTarget.vue';
import LogTools from './runtime/LogTools.vue';
import { useRuntime } from './runtime/useRuntime';
import EditorDialogs from './editor/EditorDialogs.vue';
import WorldLinks from './editor/WorldLinks.vue';
import Localization from './editor/Localization.vue';
import FolderDialog from './editor/FolderDialog.vue';
import PackInspector from './editor/PackInspector.vue';
import NativeFiles from './editor/NativeFiles.vue';
import type { Organize } from '../electron/platforms/bedrock/folders';
import PlatformDialog from './editor/PlatformDialog.vue';
import Library from './editor/Library.vue';
import ResourceTemplates from './editor/ResourceTemplates.vue';
import StudioDialog from './editor/StudioDialog.vue';
import EntityWorkspace from './editor/entities/EntityWorkspace.vue';
import EntityInspector from './editor/entities/EntityInspector.vue';
import EntityIcon from './editor/entities/EntityIcon.vue';
import { useEntityEditor } from './editor/entities/editor';
import ItemInspector from './editor/ItemInspector.vue';
import TradeWorkspace from './editor/trade/TradeWorkspace.vue';
import TradeInspector from './editor/trade/TradeInspector.vue';
import { provideTrade } from './editor/trade/editor';
import LootWorkspace from './editor/loot/LootWorkspace.vue';
import LootInspector from './editor/loot/LootInspector.vue';
import { provideLoot } from './editor/loot/editor';
import { provideRecipe } from './editor/recipes/editor';
import RecipeWorkspace from './editor/recipes/RecipeWorkspace.vue';
import RecipeInspector from './editor/recipes/RecipeInspector.vue';
import BlockInspector from './editor/blocks/BlockInspector.vue';
import { useBlocks } from './editor/blocks/editor';
import type { Face } from '../electron/platforms/bedrock/blocks/materials';
import { useParticles } from './editor/particles/editor';
import ParticleInspector from './editor/particles/inspector/ParticleInspector.vue';
import AssetInspector from './editor/AssetInspector.vue';
import Preview from './editor/Preview.vue';
import BehaviorWorkspace from './editor/controllers/BehaviorWorkspace.vue';
import BehaviorInspector from './editor/controllers/BehaviorInspector.vue';
import { useBehaviorEditor } from './editor/controllers/behavior';
import ControllerWorkspace from './editor/controllers/ControllerWorkspace.vue';
import ControllerInspector from './editor/controllers/ControllerInspector.vue';
import { inspectorOnly } from './editor/native/presentation';
import { subAncestorsKey, subInspectorKey } from './editor/resources/subInspector';
import { useControllerEditor } from './editor/controllers/editor';
import AnimationTracks from './editor/AnimationTracks.vue';
import AnimationInspector from './editor/animation/AnimationInspector.vue';
import { useAnimationEditor } from './editor/animation/editor';
import { useModelEditor } from './editor/voxel/editor';
import ModelInspector from './editor/voxel/ModelInspector.vue';
import TexturePicker from './editor/TexturePicker.vue';
import { nameCells, useStudio } from './editor/studio';
import {groups as nativeGroups} from '../electron/platforms/bedrock/native/registry';
import {useNativeEditor} from './editor/native/editor';
import {defineAsyncComponent} from 'vue';
const StructureInspector=defineAsyncComponent(()=>import('./editor/native/StructureInspector.vue'));
const SceneEditor=defineAsyncComponent(()=>import('./editor/world/SceneEditor.vue'));
const WorldStudio=defineAsyncComponent({
  loader: () => import('./editor/world/WorldStudio.vue'),
  onError(_error, _retry, fail) {
    scene.value = false;
    notify(msg('close.worldLoad'));
    fail();
  },
});
import NativeInspector from './editor/native/NativeInspector.vue';
import NativeWorkspace from './editor/native/NativeWorkspace.vue';
import {useUIEditor} from './editor/native/uiEditor';
import UISceneTree from './editor/native/UISceneTree.vue';
import UIWorkspace from './editor/native/UIWorkspace.vue';
import { authoringContext, documentJson, patch, pretty, type Catalog, type Entry } from '../electron/platforms/bedrock/bedrock';
import { isController, plugin, type Content, type MotionKind } from '../electron/platforms/bedrock/compatibility/resources';
import Inspector from './editor/Inspector.vue';
import './editor/workbench.css';

const props = defineProps<{ project: Project; session: string; theme: Theme; leaving: boolean; projectSettings?: InstanceType<typeof ProjectDialog> }>();
const emit = defineEmits<{ command: [id: string]; notify: [message: Text]; project:[info:ProjectInfo] }>();
const localization = ref<InstanceType<typeof Localization>>();
const blockInspector = ref<InstanceType<typeof BlockInspector>>();
const organizing = ref(0);
const folders = ref<InstanceType<typeof FolderDialog>>();
const nativeFiles = ref<InstanceType<typeof NativeFiles>>();
const dialogs = ref<InstanceType<typeof EditorDialogs>>();
const platformDialog=ref<InstanceType<typeof PlatformDialog>>();
const library = ref<InstanceType<typeof Library>>();
const uiTree = ref<InstanceType<typeof UISceneTree>>();
// LTree validates asynchronously. Finish the edit before taking the document
// snapshot for save/close, including when the shortcut came from its input.
function commitTreeRename() {
  return uiTree.value?.commitRename() ?? library.value?.commitRename();
}
async function renameUISelection(){
  show('uiScene');
  await nextTick();
  await uiTree.value?.renameSelection();
}
const templates = ref<InstanceType<typeof ResourceTemplates>>();
const tabStrip = ref<HTMLElement>();
const entries = ref<Resource[]>([]);
const resourceQuery = ref('');
const output = useOutput();
const formProblems = provideFormFeedback();
function available(path:string):boolean {
  return docs.files.some(file=>file.path===path)||entries.value.some(file=>!file.folder&&file.path===path);
}
function log(message:Text,level:'info'|'warning'|'error'='info',resource?:string):void {
  if (level==='info') return output.log(message,level,resource);
  output.append({message,level,...operationLocation(docs,available,message)},undefined,resource);
}
const writes = useInspectorWrites(notify);
const docs = useDocuments(props.session, {
  address:path=>virtualName(path),
  alias:path=>virtualAliases.value.get(path)??path,
  paths:()=>virtualAliases.value.keys(),refresh,
  biome:path=>catalog.value.objects.find(o=>o.path===path)?.biomeAsset,
  root: props.project.path, source: () => showSource(), preview: changes => dialogs.value!.preview(changes),
  theme: toRef(props, 'theme'), log, notify, showEditor: () => show('editor'),
  ask: (doc, reason) => dialogs.value!.ask(doc, reason),
});

const { files, selected, current, wrap, mount, select, save, focus,
  reload, checkDisk, close, canLeave, saveAs, editField, run } = docs;
const { failedBinding, bindingWrite, studio, sections, previews, pngHash, catalog, picking, binding, dragging, dropFolder, importing, previewGeneration, entry, visual, parsed,
  inspected, inspectedPath, inspectedResource, inspectedResourcePath, assetDisk, assetRevision, assetError, clearInspection, reimport,
  item, model, textures, canBind, iconPath, png, problems, changeName, property, bindSlot, bindAnimation, pick, models, pickerSlot, chooseAsset, pendingModel, openObject,
  ready, drop, dragOver, importFiles, showSource } = useStudio(props, docs, refresh, notify, () => show('inspector'), writes,
    () => library.value?.destination() ?? '');
const designing=computed(()=>!!current.value?.model&&!current.value.sourceMode&&(entry.value?.subpack?.kind??entry.value?.kind)==='uiScreen');
const native=useNativeEditor(props.session,props.project,docs,catalog,entry,()=>{
  clearInspection();
  if (!tools.value.inspector) show('inspector');
});
const inspectedResourceDoc = computed(() => inspectedResourcePath.value ? files.find(f => f.path === inspectedResourcePath.value) : undefined);
const resourceNative = useNativeEditor(props.session, props.project, docs, catalog, inspectedResource, () => {
  if (!tools.value.inspector) show('inspector');
}, { doc: inspectedResourceDoc, entry: inspectedResource });
async function openResourceSource(path: string) {
  if (!path) return;
  clearInspection();
  await docs.open(path);
  if (current.value?.path === path) {
    current.value.sourceMode = true;
    await nextTick();
    focus();
  }
}
const ui=useUIEditor(props.session,docs,native,notify,()=>{clearInspection();show('inspector')},props.project.path);
const resourceUI=useUIEditor(props.session,docs,resourceNative,notify,()=>{show('inspector')},props.project.path,inspectedResourceDoc);
provide(subInspectorKey, {
  session: props.session, project: props.project, docs, catalog, ui,
  open: openReference, source: openResourceSource,
  locate: path => locateAsset(path, false), reimport,
  create: (kind, target) => studio.value?.newNative(kind, undefined, target),
});
provide(subAncestorsKey, computed(() => new Set([inspectedPath.value || inspectedResourcePath.value || selected.value || native.path].filter(Boolean))));
const scene=ref(false);
const studio3D=ref<{leave:()=>boolean;focusScene:()=>void}>();
const sceneEditor=shallowRef<InstanceType<typeof SceneEditor>>();
const embedded=computed(()=>native.visual&&native.kind==='structure'&&!!native.data?.data?.layers);
const modeling=computed(()=>!!current.value?.model&&!current.value.sourceMode&&
  (entry.value?.kind==='model'||entry.value?.kind==='animation'));
const { tabs, tools, layout, show, toggle, reset } = useLayout(sections,designing,embedded,computed(()=>!!current.value?.pixels),modeling);
const sceneHost=shallowRef<HTMLElement>(),selectionHost=shallowRef<HTMLElement>();
// Keep the renderer and selection alive when Lattice moves or splits the editor group.
function mountScene(el:unknown){if(el)sceneHost.value=el as HTMLElement;}
watch(embedded,value=>{if(!value)sceneHost.value=undefined;});
let invokingPlugin=false;
async function runPlugin(command:string,path:string){
  const action=itemCommands.value.find(c=>c.id===command);
  if(!action||invokingPlugin||props.leaving||projectSave.saving.value||projectActions.changing.value)return;
  invokingPlugin=true;
  const session=props.session;
  let ticket:string|undefined;
  try{
    docs.commitInspector();
    await openObject(path);
    const doc=current.value;
    if(!doc?.model||doc.path!==path||entry.value?.kind!=='item')return;
    const {revision,model}=doc,hash=doc.disk.hash;
    const check=()=>{
      if(released||props.leaving||props.session!==session||current.value!==doc||doc.model!==model||
        doc.saving||doc.external||doc.readOnly||doc.revision!==revision||doc.disk.hash!==hash)
        throw failure('documents.changed');
    };
    check();
    const text=model.getValue();
    const reply=await window.desktop.pluginAction(session,{type:'run',command,path:virtualName(path),revision,hash,text});
    if(typeof reply==='string')throw failure('plugins.failed');
    ticket=reply?.ticket;
    check();
    if(!reply)return notify(msg('plugins.same'));
    const label=t('plugins.stack');
    if(!await dialogs.value!.preview([{file:path,line:0,before:label+'  '+reply.before,after:label+'  '+reply.after}],action.label))return;
    check();
    const replacement=await window.desktop.pluginAction(session,{type:'accept',ticket:reply.ticket});
    ticket=undefined;
    check();
    if(typeof replacement!=='string')throw failure('plugins.failed');
    docs.replaceJson(doc,text,replacement);
  }catch(error){if(!released)notify(errorMessage(error));}
  finally{
    invokingPlugin=false;
    if(ticket)void window.desktop.pluginAction(session,{type:'cancel',ticket}).catch(()=>{});
  }
}
function libraryOpen(path:string,inspectOnly=false){
  if(catalog.value.roots.world&&/^(level\.dat$|db\/)/i.test(path)){
    if(scene.value)studio3D.value?.focusScene();else scene.value=true;
  }
  else return openObject(path,inspectOnly);
}
const actor=shallowRef<ActorContext>();
watch(selected,()=>{actor.value=undefined;},{flush:'sync'});
const animation = useAnimationEditor(props.project.path, docs, catalog, entry, previews.modelPreviews, notify, () => {
  clearInspection();
  if (!tools.value.inspector) show('inspector');
},actor);
const workshop=useModelEditor(docs,catalog,entry,previews.modelPreviews,animation,notify,()=>{
  clearInspection();
  if(!tools.value.inspector)show('inspector');
});
function newModelMotion(){
  const path=workshop.path;
  if(!path)return;
  const stem=workshop.id.split('.').at(-1)?.toLowerCase().replace(/[^a-z0-9_]/g,'_')||'model';
  studio.value?.newObject('animation',undefined,undefined,async file=>{
    await refresh();
    if(workshop.path===path)await workshop.openMotion(file);
  },stem+'.idle');
}
watch(()=>animation.active||workshop.active,active=>{docs.deferCodeView.value=active;},{flush:'sync',immediate:true});
const mob = useEntityEditor(props.session, docs, catalog, entry, refresh, notify, () => {
  clearInspection();
  if (!tools.value.inspector) show('inspector');
});
const behavior = useBehaviorEditor(props.project.path,docs,catalog,entry,notify,()=>{
  clearInspection();
  if (!tools.value.inspector) show('inspector');
},actor);
const controller = useControllerEditor(props.project.path, props.session, docs, catalog, entry, previews.modelPreviews, notify, () => {
  clearInspection();
  if (!tools.value.inspector) show('inspector');
},actor);
const { draft: particle, problems: particleProblems } = useParticles(() => props.project.version, docs, catalog, entry);
async function copyParticleCommand() {
  if (!particle.value?.identifier) return;
  try {
    await navigator.clipboard.writeText('/particle ' + particle.value.identifier + ' ~ ~1 ~');
    notify(msg('particlePreview.copied'));
  } catch (error) { notify(errorMessage(error)); }
}
const { draft: blockDraft, preview: blockPreview, face: blockFace, faceEditing, selection: blockSelection,
  register: registerTerrain, problems: blockProblems } = useBlocks(props.session, () => props.project.version, docs, catalog, entry, refresh,entries);
function selectBlockFace(face?: Face) {
  blockFace.value = face;
  if (!face) return;
  clearInspection();
  show('inspector');
}
const sharedResources = provideLoot(props.session, () => props.project.version, docs, catalog, entry, notify, async path => {
    resourceQuery.value = '';
    show('resources');
    await locate(path,true);
  }, openObject,()=>props.leaving);
const { active: lootVisual, state: lootBoard, error: lootError, problems: lootProblems, refresh: refreshLoot } = sharedResources;
const { active: tradeVisual, state: tradeBoard, error: tradeError, problems: tradeProblems } =
  provideTrade(() => props.project, docs, entry, sharedResources);
const { active: recipeVisual, board: recipeBoard, error: recipeError, problems: recipeProblems } =
  provideRecipe(() => props.project.version, docs, catalog, entry, sharedResources, () => {
    clearInspection();
    if (!tools.value.inspector) show('inspector');
  });
const projectSave = useProjectSave(docs, {
  writes, log, binding:bindingWrite, catalog: () => catalog.value, settings: () => props.projectSettings, table: () => localization.value,
  busy: () => !!(props.projectSettings?.busy || localization.value?.busy || studio.value?.busy || controller.binding || mob.busy ||
    organizing.value || blockInspector.value?.busy || folders.value?.busy || dialogs.value?.busy || binding.value || importing.value),
  index: async saved => {
    if (saved.length || catalogState.value?.issue) await refresh();
    else await pendingRefresh;
    if (catalogState.value?.issue) throw new EditorError(msg('errors.file', { path: props.project.name, reason: catalogState.value.issue }));
    for (const path of saved) {
      const doc = files.find(f => f.path === path);
      if (doc) indexedWrites.set(path, doc.disk.hash);
    }
  },
});
function agentSelection(): import('../electron/agent/protocol').LiveDocument['semantic'] {
  if(ui.screen)return {kind:'uiScreen',node:ui.state.id,root:ui.state.root,width:ui.state.width,height:ui.state.height};
  if (current.value?.sourceMode) return;
  if (animation.active) return { kind: 'animation', definition: animation.id, bone: animation.bone, channel: animation.channel,
    keys: animation.selection.slice(0, 8).map(k => ({ bone: k.bone, channel: k.channel, time: k.time })),
    count: animation.selection.length };
  if (controller.active) return { kind: 'controller', definition: controller.id, state: controller.name, edge: controller.edge };
  if (blockDraft.value) return { kind: 'block', face: blockFace.value ?? null, states: { ...blockSelection.value } };
  if (item.value) return { kind: 'item', identifier: item.value.id };
}
const agent = useAgent(props.session, docs, () => ({
  pending: { settings: !!props.projectSettings?.dirty, translations: !!localization.value?.dirty, inspector: !!writes.pending.size },
  deletionBusy: !!(studio.value?.busy || blockInspector.value?.busy || localization.value?.busy ||
    props.projectSettings?.busy || controller.binding || mob.busy || folders.value?.busy || dialogs.value?.busy),
  inspectedHash: assetDisk.value?.hash,
  semantic: agentSelection(),
  inspected: inspected.value ?? inspectedResource.value, iconPath: iconPath.value,
  thumbnail: async (path, geometry, signal) =>
    (await previews.thumbnail(geometry ? { path, geometry } : path, signal))?.url,
  entry: entry.value, item: item.value, locked: props.leaving || projectSave.saving.value || !!binding.value || !!importing.value || !!organizing.value,
  image: assetDisk.value?.kind === 'png' ? assetDisk.value.content : current.value?.disk.kind === 'png' ? current.value.disk.content : png.value,
}), () => emit('command', 'agentSettings'), refresh, finishDeletion);
const game = useRuntime(props.session, docs, output, {
  save: projectSave.save,
  runProfile: () => projectActions.state.value.runtime,
  show: () => {
    Object.assign(outputView.filters, { query: '', origin: '', level: '' });
    outputView.state.atEnd = true;
    show('output');
  },
  notify: message => emit('notify', message), asset: locateAsset, refresh: refreshLoot,
  enabled: () => !sections.value.includes('world'),
});
const { target: runTarget, state: gameState, status: logStatus, history: runs } = game;
const currentRun = () => gameState.value?.id ?? '';
const mergePreviewProblems = providePreviewDiagnostics(docs,output,available,locateAsset);
const {directive:vInspectorFeedback,problems:inspectorProblems}=useInspectorFeedback(
  docs,()=>resourceNative.active?resourceNative:native,
  ()=>inspected.value?.path??inspectedResource.value?.path??current.value?.path,()=>show('problems'),()=>problems.value);
const failedSaves = computed(()=>saveFailures(docs,available,projectSave.problems.value));
const saveSummary=computed(()=>projectSave.problems.value.map(displayMessage=>display(displayMessage)).join('\n'));
const saveResources=computed(()=>{
  const paths=new Set(failedSaves.value.flatMap(issue=>issue.path?[issue.path]:[]));
  return paths.size?[...paths].join(' · '):t('components.savePending');
});
const publication=shallowRef<ReturnType<typeof packageFindings>>([]);
const studioFailure=shallowRef<Text>();
const actionFailure=shallowRef<Text>();
function reportError(message?:Text) {
  actionFailure.value=message;
  if(message)log(message,'error');
}
function reportStudio(message?:Text) {
  studioFailure.value=message;
  if(message)log(message,'error');
}
function reportPackage(report?:import('../electron/platforms/bedrock/compatibility/report').PackCheck) {
  publication.value=report?packageFindings(report,available,locateIssue):[];
  for(const {id,...entry}of publication.value)output.append(entry);
}
watch([catalog,()=>props.project.version,()=>props.session],()=>{
  publication.value=[];
  actionFailure.value=studioFailure.value=undefined;
});
const boardProblems = computed(() => [...lootProblems.value, ...tradeProblems.value]);
const operationProblems=computed(()=>{
  const issues=[...failedSaves.value,...publication.value];
  const messages:Text[]=[];
  if(failedBinding.value)messages.push(failedBinding.value.reason);
  if(studioFailure.value)messages.push(studioFailure.value);
  if(actionFailure.value)messages.push(actionFailure.value);
  if(entry.value?.kind==='particle'&&!particle.value&&!current.value?.sourceMode)
    messages.push(msg('errors.file',{path:entry.value.path,reason:msg('particlePreview.invalid')}));
  for (const { path, message } of boardProblems.value) {
    if (message) messages.push(msg('errors.file', { path, reason: message }));
  }
  return mergeOperations(issues, saveFailures(docs, available, messages, 'operation'));
});
const problemView = useLogView(() => output.issues.value, false, currentRun, () => [...formProblems.value,...operationProblems.value,...mergePreviewProblems([
  ...resourceProblems('particle', current.value?.path, particleProblems.value),
  ...resourceProblems('block', current.value?.path, blockProblems.value),
  ...resourceProblems('controller',current.value?.path,controller.problems),
  ...resourceProblems('controller',current.value?.path,behavior.problems),
  ...resourceProblems('animation',current.value?.path,animation.problems),
  ...resourceProblems('entity',current.value?.path,mob.problems),
  ...recipeProblems.value,
  ...independentReports(boardProblems.value, inspectorProblems.value),
],mob.externalRefs,mob.rp.file?.path,mob.rp.raw)]);
const outputView = useLogView(() => output.rows.value, true, currentRun, undefined, () => game.selected.value);
function clearLogs() {
  game.clearLogs();
  if (outputView.filters.origin.startsWith('run:')) outputView.filters.origin = '';
}
watch([currentRun, game.selected], () => {
  for (const view of [problemView, outputView]) Object.assign(view.filters, { query: '', level: '', origin: '' });
});

function notify(message: Text) {
  log(message, notificationLevel(message), selected.value || undefined);
  emit('notify', message);
}
// File drops in the composer attach context only. Never import them as game assets.
function routeFiles(event: DragEvent) {
  if ((event.target as Element)?.closest('.ml-agent')) { dragging.value = false; return; }
  if (event.type === 'drop') void drop(event);
  else dragOver(event);
}
function beginAssetDrag(event:DragEvent) {
  const path = (event.target as Element).closest<HTMLElement>('[data-object]')?.dataset.object;
  const kind = catalog.value.objects.find(o => o.path === path)?.kind;
  if (!mob.active && (!kind || plugin(kind).section !== 'assets')) return;
  // Keep the model inspector mounted while dropping a preview texture.
  if (inspected.value?.kind === 'model' && kind === 'texture') return;
  if (item.value || blockDraft.value || particle.value || mob.active || behavior.active || controller.active || (animation.active && kind==='model') || (workshop.active && kind==='texture')) clearInspection();
  if (blockDraft.value) faceEditing.begin(event);
}
async function locateIssue(issue:import('../electron/platforms/bedrock/compatibility/report').PackIssue) {
  if (/(^|\/)manifest\.json$/.test(issue.path)) await nativeSource(issue.path,true);
  if (issue.line) return docs.navigate(issue.path,{startLineNumber:issue.line,endLineNumber:issue.line,
    startColumn:issue.column??1,endColumn:issue.column??1});
  await docs.navigateReference(issue);
}
async function locateAsset(path: string, inspect = true, clip?: string, context?:ActorContext) {
  resourceQuery.value = '';
  show('resources');
  await nextTick();
  if (inspect) await openObject(path);
  if (context && selected.value===path) actor.value=context;
  if (clip && animation.path === path && animation.ids.includes(clip)) animation.choice = clip;
  if (clip && behavior.path===path && behavior.ids.includes(clip)) behavior.choice=clip;
  if (clip && controller.path === path && controller.ids.includes(clip)) controller.choice = clip;
  await locate(catalog.value.objects.find(o=>o.path===path)?.biomeAsset?.primary??path, true);
}
async function openReference(path:string,clip?:string,alias?:string){
  if(clip&&mob.active&&mob.side==='rp'){
    // Switching documents cancels the entity preview. Finish its lookup
    // before taking the snapshot, even when reopening a second binding quickly.
    const from=mob.path;
    await nextTick();
    await mob.resolveAppearance();
    if(!from||mob.path!==from||mob.side!=='rp')return;
  }
  const origin=clip && mob.active ? mob.actor(alias??Object.keys(mob.maps).find(k=>mob.maps[k]===clip)??'') : actor.value;
  return locateAsset(path,true,clip,origin);
}
async function returnToActor(){
  const context=actor.value;
  if(!context)return;
  await locateAsset(context.path);
  if(!mob.active||mob.id!==context.id)return;
  mob.side=context.side;
  mob.open('motions');
  if(context.side==='rp')await mob.rp.whenRead();
  await nextTick();
  if(!mob.active||mob.id!==context.id||mob.page!=='motions'||mob.side!==context.side)return;
  const row=document.querySelector<HTMLElement>('[data-mob-binding="'+CSS.escape(context.alias)+'"]');
  row?.scrollIntoView({block:'center'});
  row?.querySelector<HTMLElement>('[data-motion-ref]')?.focus({preventScroll:true});
}
function newLoot(id:string,bind:(path:string)=>boolean) {
  const doc=current.value,revision=doc?.revision;
  if (!doc || doc.readOnly || doc.external || doc.saving) return;
  const base='blocks/'+id.split(':').at(-1);
  const taken=new Set(catalog.value.objects.filter(o=>o.kind==='loot').map(o=>o.id?.toLowerCase()));
  let stem=base, n=1;
  while (taken.has('loot_tables/'+stem.toLowerCase()+'.json')) stem=base+'_'+(++n);
  studio.value?.newObject('loot',undefined,undefined,async path=>{
    try {
      await refresh();
      await nextTick();
      const row=catalog.value.objects.find(o=>o.kind==='loot' && o.path===path);
      if (!row?.id || row.issue || row.id.length>256 || doc!==current.value || doc.external ||
          doc.revision!==revision || doc.sourceMode || !bind(row.id)) notify(msg('loot.linkChanged',{path}));
    } catch(error) { notify(errorMessage(error)); }
  },stem);
}
function newReference(kind:MotionKind,alias:string){
  const source=mob.path,side=mob.side;
  studio.value?.newObject(kind,undefined,undefined,async (path,play)=>{
    try{
      await refresh();
      if(mob.path!==source || mob.side!==side)return;
      const result=await mob.bindNew(path,alias,play);
      if(result)await openReference(path,result.id,result.key);
    }catch(error){notify(errorMessage(error));}
  });
}
const modelDraft = computed(() => {
  const doc = files.find(f => f.path === model.value?.path);
  return doc?.dirty && doc.revision ? doc.model?.getValue() : undefined;
});
const itemPlatform=computed(()=>catalog.value.platforms?.find(r=>r.kind==='item'&&r.path===current.value?.path));
const savingTab=ref(false);
async function setJavaTab(tab:import('../electron/application/itemTargets').Tab){
  const row=itemPlatform.value,revision=catalog.value.platformRevision;
  if(!row||revision===undefined||savingTab.value||dirty.value.size)return;
  savingTab.value=true;
  try{
    await window.desktop.changePlatforms(props.session,{revision,ids:[row.id],setting:{scope:row.scope,tab,
      loaders:row.scope==='java'&&row.loaders?[...row.loaders]:undefined},preview:false});
    await refresh();
  }catch(e){notify(errorMessage(e));}
  finally{savingTab.value=false;}
}
const dirty = computed(() => new Set(files.filter(f => f.dirty).map(f => f.path)));
const visibleFiles = computed(() => files.filter(f => !f.headless));
// The project shortcut must remain available before a handle is released.
// commitAction writes the preview as one document edit when saving.
const cameraPending = computed(() => !!native.cameraDraft && native.cameraDraft.path === native.path &&
  native.cameraDraft.version === native.state?.version && !native.locked && Object.keys(native.cameraDraft.values).length > 0);
const pendingOrder = reactive(new Map<string, string[]>());
const projectActions = useProjectActions(props.session,{
  busy:()=>!!(props.leaving || game.busy.value || game.controls.value.active || runTarget.value?.busy ||
    scene.value || agent.busy || projectSave.saving.value || importing.value || organizing.value || binding.value ||
    props.projectSettings?.busy || localization.value?.busy || blockInspector.value?.busy || controller.binding ||
    mob.busy || folders.value?.busy || dialogs.value?.busy || studio.value?.busy || files.some(doc=>doc.saving)),
  dirty:()=>!!(projectSave.dirty.value || cameraPending.value || pendingOrder.size || files.some(doc=>doc.external)),
  async settle(){
    if (document.querySelector('dialog[open]')) throw failure('workbench.busy');
    const rename = commitTreeRename();
    if (rename && !await rename) throw failure('workbench.busy');
    docs.commitInspector();
    await nextTick();
  },
  changed:info=>emit('project',info),
  async reload(){
    indexedWrites.clear();
    await refresh();
    if (catalogState.value?.issue) throw new EditorError(msg('errors.file',{path:props.project.name,reason:catalogState.value.issue}));
    const available = new Set(entries.value.filter(item=>!item.folder).map(item=>item.path));
    const removed = new Set<string>();
    for (const doc of files) if (!doc.biome && !doc.readOnly && !available.has(doc.path)) removed.add(doc.path);
    await checkDisk(undefined,removed);
    for (const doc of [...files]) {
      if (doc.dirty || doc.saving || doc.readOnly || !doc.external) continue;
      if (!available.has(doc.path) && !doc.biome) removed.add(doc.path);
      else await reload(doc);
    }
    if (removed.size) await docs.closeDeleted(removed);
    docs.reindex();
    previewGeneration.value++;
    assetRevision.value++;
    previews.recheck();
  },
  log,
  notify(message){ log(message); emit('notify',message); },
  problem(message){ reportError(message); emit('notify',message); },
});
watch([()=>props.project.defaultScope,()=>catalog.value.platforms?.filter(r=>r.scope!=='bedrock')
  .map(r=>[r.id,r.scope,r.loaders].join('/')).join('|')],()=>{void game.refreshTargets();});
watch(() => projectActions.state.value.runtime, (now, before) => {
  if (before && now && (now.generation !== before.generation || now.profile !== before.profile || now.version !== before.version))
    void game.refreshTargets();
});
watch(projectSave.saving,value=>{if(!value) projectActions.schedule()});
// The old workbench stays mounted through save prompts and project opening.
// Pause background IPC before the host releases its session; cancelling a
// switch restores both the timer and disk-backed previews.
let deferredDisk=false;
function diskPaused() {
  if (props.leaving) deferredDisk=true;
  return props.leaving;
}
async function resumeDisk() {
  deferredDisk=false;
  await refresh();
  if (diskPaused()) return;
  const active=new Set(entries.value.filter(entry=>!entry.folder).map(entry=>entry.path));
  const removed=new Set(files.map(doc=>doc.biome?.source??doc.path).filter(path=>!active.has(path)));
  await checkDisk(undefined,removed,diskPaused);
}
watch(()=>props.leaving,value=>{
  projectActions.pauseStatus(value);
  previews.pauseCache(value);
  if (!value&&deferredDisk) void resumeDisk();
},{immediate:true,flush:'sync'});
const bindingBusy = computed(() => !!(binding.value || blockInspector.value?.busy || controller.binding || mob.busy));
const state = computed<EditorState>(() => {
  const doc = current.value;
  const inspectedDoc=resourceNative.active&&inspectedResourceDoc.value;
  const undoDoc = inspectedDoc || (native.linkedHistory ? files.find(f=>f.path===native.linkedPath) : mob.active ? mob.history : doc);
  return {
    sections: sections.value, resourceOnly: catalog.value.roots.bp === undefined && catalog.value.roots.rp !== undefined, multipleTabs: visibleFiles.value.length > 1,
    game: sections.value.includes('world') ? undefined : game.controls.value,
    project: projectActions.state.value,
    projectDirty: projectSave.dirty.value || binding.value || cameraPending.value, projectSaving: projectSave.saving.value,
    pixels: !!doc?.pixels && !inspectedDoc,
    visual: !!doc?.pixels || !!inspectedDoc || native.visual || visual.value || !!particle.value || lootVisual.value || tradeVisual.value || recipeVisual.value || behavior.active || controller.active || animation.active || workshop.active || mob.active || !!blockPreview.value, filename: doc?.path, text: !!doc?.model, dirty: !!doc?.dirty, saving: !!doc?.saving,
    undo: !inspectedDoc&&ui.path?ui.canUndo:undoDoc?.pixels?.canUndo ?? (!!undoDoc?.revision && !!undoDoc.model?.canUndo()),
    redo: !inspectedDoc&&ui.path?ui.canRedo:undoDoc?.pixels?.canRedo ?? (!!undoDoc?.revision && !!undoDoc.model?.canRedo()),
    tools: tools.value, wrap: wrap.value,
  };
});

const resourcesByPath = computed(() => new Map(catalog.value.objects.map(o => [o.path,o])));
const virtualNames=computed(()=>new Map(entries.value.map(f=>[f.path,f.virtualPath])));
const virtualAliases=computed(()=>new Map(entries.value.flatMap(f=>f.virtualPath?[[f.virtualPath,f.path] as const]:[])));
function virtualName(path:string):string{return virtualNames.value.get(path)??path;}
const docTabs = computed(() => {
  const names = new Set<string>();
  const repeated = new Set<string>();
  for (const doc of visibleFiles.value) {
    const name = basename(doc.path);
    if (names.has(name)) repeated.add(name);
    names.add(name);
  }
  return visibleFiles.value.map(doc => {
    const obj = resourcesByPath.value.get(doc.path);
    const linked = obj && (obj.kind==='recipe'||obj.kind==='loot');
    const file = basename(doc.path);
    const label = obj?.editorName || (doc === current.value && item.value?.name) || obj?.relatedName
      || (obj && (obj.gameName || !doc.sourceMode && !linked && obj.label!==file) && obj.label)
      || (repeated.has(file) ? virtualName(doc.path) : file);
    const kind=obj && (obj.kind==='biome'||obj.kind==='clientBiome'||obj.kind==='fog') ? obj.kind : undefined;
    return { value: doc.path, icon:obj && (linked || obj.kind==='block' || obj.kind==='item' || obj.kind==='entity') ? icons[obj.kind] : kind && icons[kind],
      entity: !!obj && obj.kind === 'entity',
      title:obj ? resourceTitle(obj) : virtualName(doc.path),
      label: (doc.dirty ? '● ' : '') + (kind && !obj?.editorName ? plugin(kind).label+' / ' : '') + label };
  });
});
const fileMenu = computed(() => visibleFiles.value.map(({ path }) => ({
  id: path, label: resourcesByPath.value.get(path)?.editorName || virtualName(path), icon: path === selected.value ? 'check' as const : undefined,
})));
function reorder(options: Option[]) {
  const order = options.map(t => t.value);
  files.sort((a, b) => {
    const ia = order.indexOf(a.path), ib = order.indexOf(b.path);
    return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
  });
}
const tabActions = computed<MenuItem[]>(() => [
  { id: 'save', label: t('commands.saveProject'), shortcut: shortcutFor('save'), icon: 'save', disabled: !state.value.projectDirty || state.value.projectSaving },
  { id: 'saveFile', label: t('commands.saveFile'), shortcut: shortcutFor('saveFile'), disabled: !state.value.dirty || state.value.saving },
  { id: 'saveAs', label: t('menu.saveAs'), shortcut: shortcutFor('saveAs'), disabled: !state.value.text || state.value.saving },
  { id: 'locate', label: t('workbench.locate'), icon: 'folder', disabled: !entry.value },
  { id: 'divider', label: '', separator: true },
  { id: 'closeTab', label: t('commands.closeTab'), shortcut: shortcutFor('closeTab'), disabled: !current.value || state.value.saving },
  { id: 'closeOthers', label: t('workbench.closeOthers'), disabled: files.length <= 1 },
  { id: 'closeFiles', label: t('workbench.closeAll'), disabled: !files.length },
]);
// LTabs renders native buttons without a label slot. Anchor each close button
// beside its tab so that a close click never starts a drag or selects the file.
function vTabAnchors(list: HTMLElement) {
  list.querySelectorAll<HTMLElement>('[role=tab]').forEach((tab, index) => {
    tab.style.setProperty('anchor-name', '--doc-tab-' + index);
    const option=docTabs.value[index];
    tab.classList.toggle('resource-tab',!!option?.icon);
    if (option?.title) tab.title=option.title;
    else tab.removeAttribute('title');
    const label = tab.textContent ?? '';
    if (tab.dataset.tabLabel !== label) tab.dataset.tabLabel = label;
  });
}
const hoveredTab = ref('');
function tabPath(event: MouseEvent) {
  return (event.target as Element).closest<HTMLElement>('[data-value]')?.dataset.value;
}
async function tabContext(event: MouseEvent, openAt: (e: MouseEvent) => void) {
  const path = tabPath(event);
  if (path === undefined) return;
  await select(path);
  openAt(event);
}
function closeTab(event: MouseEvent) {
  const path = tabPath(event);
  const doc = files.find(file => file.path === path);
  if (doc) void close(doc);
}
function scrollTabs(event: WheelEvent) {
  if (event.deltaY) tabStrip.value!.scrollLeft += event.deltaY;
}
async function locate(path: string, explicit = false) {
  await nextTick();
  tabStrip.value?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  await library.value?.scrollTo(path, explicit);
}
watch(selected, path => locate(path));
watch(inspectedPath, async path => {
  if (!path || !inspected.value) return;
  await nextTick();
  library.value?.scrollTo(path);
});

let released = false;
let generation = 0;
let pendingRefresh: Promise<void> | undefined;
let indexedRevision = -1;
let requestedRevision = -1;
const catalogState = shallowRef<{ issue?: Text }>();
const changedFiles = new Set<string>();
function refresh(): Promise<void> {
  if (released) return Promise.resolve();
  const ticket = ++generation;
  const requested = requestedRevision;
  // An empty catalog can be valid. Only the current request can publish readiness.
  catalogState.value = {};
  pendingRefresh = window.desktop.catalog(props.session).then(({ revision, ...next }) => {
    // A native file notification can supersede a refresh between two imports.
    if (ticket !== generation) return pendingRefresh;
    if (revision !== undefined && revision < requestedRevision) return refresh();
    indexedRevision = revision ?? -1;
    // Pending keys exist only in the inspector's preview. Never add them
    // to disk entries or the authoritative reference graph.
    next.icons = textureMap(next,'icon');
    next.terrain = textureMap(next,'terrain');
    // Inspector lookup accepts the public path as well as native aliases.
    // Non-enumerable so atlas pickers do not list the same texture twice.
    for(const row of next.objects){
      if(row.kind!=='texture'||!row.virtualPath)continue;
      for(const map of [next.icons,next.terrain])if(!Object.hasOwn(map,row.virtualPath))
        Object.defineProperty(map,row.virtualPath,{value:row.path,configurable:true});
    }
    catalog.value = next;
    // Publish additions/removals and related fingerprints in the same tick.
    // A row for a deleted texture must not schedule another native read.
    previews.invalidate([...changedFiles]);
    changedFiles.clear();
    entries.value = next.entries;
    catalogState.value = undefined;
  }).catch(reason => {
    if (ticket !== generation) return pendingRefresh;
    const issue = errorMessage(reason);
    catalogState.value = { issue };
    if (typeof issue !== 'string' && issue.key === 'errors.closed' &&
        issue.location?.channel === 'catalog' && issue.location.code === 'catalog-released') return;
    if (requestedRevision > requested) return refresh();
    notify(issue);
  }).finally(() => {
    if (ticket === generation) pendingRefresh = undefined;
  });
  return pendingRefresh;
}
log(msg('workbench.project', { name: props.project.name }));
void refresh();
watch(() => [props.project.type, props.project.version, props.project.platform, props.project.defaultScope, JSON.stringify(props.project.experiments)], () => void refresh());
const indexedWrites = new Map<string, string>();
const unsubscribe = window.desktop.onProjectChange(async event => {
  if (released || event.session !== props.session || diskPaused()) return;
  projectActions.schedule();
  const checked = checkDisk(event.paths,event.removed && new Set(event.removed),diskPaused);
  // A staged rename often arrives after our explicit save refresh. Skip only
  // exact, hash-verified echoes, never a directory or an unknown change.
  if (event.paths.length && event.paths.every(path => indexedWrites.has(path) &&
    files.some(doc => doc.path === path && indexedWrites.get(path) === doc.disk.hash))) {
    for (const path of event.paths) indexedWrites.delete(path);
    const unchanged = await checked;
    if (released || diskPaused() || !unchanged) return;
    if (event.paths.every(path => unchanged.has(path))) {
      if (event.paths.includes(inspectedPath.value)) assetRevision.value++;
      if (model.value?.path && event.paths.includes(model.value.path)) previewGeneration.value++;
      return;
    }
  }
  if (event.refresh || event.paths.some(path => /\.(json|lang)$/i.test(path))) {
    // Never discard a directory notification by guessing which writer caused
    // it. Even covered events still check open documents and evict previews.
    if (event.revision !== undefined && event.revision <= indexedRevision) {
      previews.invalidate(event.paths);
    } else {
      for (const path of event.paths) changedFiles.add(path);
      if (event.revision !== undefined) requestedRevision = Math.max(requestedRevision, event.revision);
      if (!pendingRefresh || event.revision === undefined) void refresh();
    }
  } else previews.invalidate(event.paths);
  if (!studio.value?.busy && inspectedPath.value && (!event.paths.length || event.paths.some(path =>
    path === inspectedPath.value || inspectedPath.value.startsWith(path + '/')))) assetRevision.value++;
  if (event.paths.some(path => path === iconPath.value || path === model.value?.path || path === model.value?.texture))
    previewGeneration.value++;
});
const offTarget=window.desktop.onAgent((sid,event)=>{
  if(sid===props.session&&event.type==='liveTarget')game.configured(event.target);
});
onBeforeUnmount(offTarget);
onBeforeUnmount(() => { released = true; generation++; pendingRefresh = undefined; unsubscribe(); });

async function saveCopy(path: string, source: Document) {
  await saveAs(path, source);
  if (current.value?.path === (virtualAliases.value.get(path)??path)) current.value.sourceMode = true;
  await refresh();
}

type RemovalReview=import('../electron/platforms/bedrock/references/graph').RemovalReview;
async function applyFolder(change: Organize, hash: string | null, impact?:RemovalReview) {
  if (change.op === 'components') return organize(change, hash);
  organizing.value++;
  try { await organize(change, hash,impact); }
  finally { organizing.value--; }
}
async function finishDeletion(paths: Set<string>) {
  if (paths.has(inspectedPath.value)) clearInspection();
  for (const path of paths) {
    indexedWrites.delete(path);
    changedFiles.add(path);
  }
  previews.forget(paths);
  await docs.closeDeleted(paths);
  previewGeneration.value++;
  await refresh();
  if(files.length)await checkDisk();
}
async function organize(change: Organize, hash: string | null,impact?:RemovalReview) {
  const before = catalog.value.tree.folders;
  const deletion = change.op === 'delete' || change.op === 'remove' && change.deleteFiles ? change : undefined;
  const removed = impact?.deleted ?? [...deletion?.deleteFiles ?? [], ...deletion?.expected?.attachments ?? []];
  if (deletion) {
    docs.commitInspector();
    await nextTick();
    if (projectSave.saving.value || organizing.value > 1 || binding.value || importing.value || studio.value?.busy ||
        blockInspector.value?.busy || localization.value?.busy || props.projectSettings?.busy) throw failure('workbench.busy');
    if (projectSave.dirty.value || files.some(doc => doc.saving || doc.external)) throw failure('workbench.saveFirst');
    const opened = new Map(files.map(doc => [doc.path,doc.biome?catalog.value.objects.find(e=>e.path===doc.path)?.hash:doc.disk.hash]));
    if (removed.some(row => opened.has(row.path) && opened.get(row.path) !== row.hash ||
        row.path === inspectedPath.value && assetDisk.value && assetDisk.value.hash !== row.hash)) throw failure('errors.conflict');
  }
  await window.desktop.organize(props.session, change, hash);
  if (deletion) return finishDeletion(new Set(removed.map(row => row.path)));
  await refresh();
  if (change.op === 'new') {
    const created = catalog.value.tree.folders.find(f => f.panel === change.panel && f.parent === change.parent
      && f.name === change.name.trim() && !before.some(old => old.id === f.id));
    if (created) {
      await nextTick();
      await library.value?.reveal(created.id);
    }
  }
}

function relocateNative(destination?:string) {
  if (entry.value && native.active) folders.value?.show('batch',undefined,'',[entry.value],[],destination?[destination]:undefined);
}
async function moveNative(moves: import('../electron/platforms/bedrock/references/move').Move[], baseline: import('../electron/platforms/bedrock/references/move').MoveBaseline) {
  docs.commitInspector();
  await nextTick();
  if (projectSave.saving.value || organizing.value || binding.value || importing.value || studio.value?.busy) throw failure('workbench.busy');
  if (projectSave.dirty.value || files.some(doc=>doc.saving || doc.external)) throw failure('workbench.saveFirst');
  organizing.value++;
  try {
    const paths = new Set(moves.map(m=>m.path));
    const active = moves.find(m=>m.path===selected.value || m.path===inspectedPath.value);
    await window.desktop.moveAssets(props.session,moves,baseline);
    if (paths.has(inspectedPath.value)) clearInspection();
    previews.forget(paths);
    await docs.closeDeleted(paths);
    await refresh();
    await checkDisk();
    previewGeneration.value++;
    const destination=(active ?? moves[0]).destination;
    await locateAsset(virtualAliases.value.get(destination)??destination,!!active);
  } finally { organizing.value--; }
}

// Keep drag feedback synchronous. Serialize metadata writes against the latest accepted hash.
const inspectorResource = computed(() => props.project.path + '/' + selected.value);
const componentOrder = computed(() => pendingOrder.get(selected.value) ?? catalog.value.tree.componentOrder[selected.value]);
const failedWrites = ref<Text[]>([]);
function saveOrder(order: string[]) {
  const path = selected.value;
  pendingOrder.set(path, order);
  const pending = pendingOrder.get(path);
  const clear = () => { if (pendingOrder.get(path) === pending) pendingOrder.delete(path); };
  let baseline: string | null | undefined;
  writes.schedule('order:' + path, { path: 'lattice/folders.json', discard: clear, write: async () => {
    if (baseline === undefined) baseline = catalog.value.treeHash;
    await applyFolder({ op: 'components', path, order }, baseline);
    clear();
  } });
}

// A tree selection can differ from the active inspector. Keep the original path and
// write only the selected name, without opening a tab or saving unrelated drafts.
async function renameResource(target: Entry, value: string, languages: Catalog['languages']) {
  const { path, hash, translation, literal, kind } = target;
  if (value === (target.gameName ?? target.label)) return;
  if (!hash || !translation) throw failure('errors.conflict');
  if (projectSave.saving.value || organizing.value || importing.value || binding.value || writes.pending.size ||
      studio.value?.busy || localization.value?.busy) throw failure('workbench.busy');
  if (!literal && localization.value?.dirty) throw failure('workbench.languages');
  if (files.some(doc => (doc.path === path || !literal && /(^|\/)texts\//.test(doc.path)) &&
      (doc.dirty || doc.saving || doc.external))) throw failure('workbench.saveFirst');
  const disk = await window.desktop.readDocument(props.session, path);
  if (disk.hash !== hash) throw failure('errors.conflict');
  let changed: string[];
  if (literal) {
    const root = 'minecraft:' + kind;
    const field = [root, 'components', 'minecraft:display_name'];
    const current = documentJson(path, disk.content)[root].components['minecraft:display_name'];
    if (typeof current !== 'string') field.push('value');
    const result = await window.desktop.saveDocument(props.session, path, patch(disk.content, field, value, path), hash);
    if (result.status === 'changed') throw failure('errors.conflict');
    changed = [path];
  } else {
    const cells = nameCells(languages, translation, value, kind === 'entity');
    if (catalog.value.objects.some(other => other.path !== path && cells.some(cell => other.translation === cell.key)))
      throw failure('library.sharedName');
    changed = await window.desktop.saveLanguages(props.session, { hashes: languages.hashes, locales: [], cells });
  }
  await refresh();
  await checkDisk(changed);
}

async function manageAsset(action: 'move' | 'duplicate', path: string, folder?:string) {
  if (importing.value || binding.value || studio.value?.busy) return notify(msg('workbench.busy'));
  const obj = catalog.value.objects.find(row => row.path === path);
  if (!obj || (obj.kind !== 'trade' && obj.kind !== 'particle' && plugin(obj.kind).inspector !== 'asset')) return;
  try {
    const { hash, content } = await window.desktop.readDocument(props.session, path);
    if (action === 'duplicate') {
      const draft = docs.files.find(f => f.path === path);
      if (obj.kind === 'trade') studio.value?.copyTrade(obj,draft?.model?.getValue() ?? content,folder);
      return;
    }
    studio.value?.editAsset(obj, hash);
  } catch (error) { notify(errorMessage(error)); }
}

async function nativeSource(path: string, pack: boolean) {
  clearInspection();
  await docs.open(path);
  if (current.value?.path === path) {
    current.value.packSettings = pack;
    if (pack) show('inspector');
    showSource();
  }
}

async function command(id: string, folder?: string) {
  if (id.startsWith('projectProfile:') || id.startsWith('runtimeProfile:') || id === 'runtimeProfileAuto' || ['projectUndo','projectRedo','projectBuild','projectRebuild','projectClear'].includes(id))
    return projectActions.execute(id);
  if (projectActions.changing.value) return;
  if (['save', 'saveFile', 'saveAs', 'closeTab', 'closeOthers', 'closeFiles', 'buildGame', 'runGame', 'deployGame'].includes(id)) {
    const pending = commitTreeRename();
    if (pending && !await pending) return;
  }
  if(scene.value&&id==='world-scene')return studio3D.value?.focusScene();
  if(id==='world-scene'){scene.value=true;return;}
  if (id.startsWith('runtime-') || ['buildGame','runGame','deployGame','stopGame','cancelRun','gameSettings','gameLog','exitGame'].includes(id))
    return game.command(id);
  if (id === 'export' && localization.value?.dirty) return notify(msg('workbench.languages'));
  if (id === 'export' && (projectSave.saving.value || writes.pending.size || organizing.value || binding.value || importing.value))
    return notify(msg('workbench.saveFirst'));
  if (id.startsWith('create-')) return studio.value?.newObject(id.slice(7) as Content | MotionKind | 'model', folder);
  if (id==='native-import') return studio.value?.newNative('import',folder);
  const group=nativeGroups.find(g=>id==='native-create-'+g);
  if (group) return studio.value?.newNative(group,folder);
  switch (id) {
    case 'copyContext': {
      const active = item.value && current.value && {
        id: item.value.id, format:item.value.format, icon: item.value.icon, revision: current.value.revision, dirty: current.value.dirty,
      };
      const context = authoringContext(props.project.type, props.project, entry.value, active);
      await navigator.clipboard.writeText(pretty({ ...context, nativeFile: current.value?.path, nativeRoots: catalog.value.roots }));
      notify(msg('workbench.copied'));
      break;
    }
    case 'localize': return localization.value?.show();
    case 'native': case 'manifests': return nativeFiles.value?.show(id === 'manifests');
    case 'export': return studio.value?.exportDialog();
    case 'import-script': return studio.value?.pickScript(folder);
    case 'moreResources': return templates.value?.show(folder ?? (library.value?.destination() || undefined));
    case 'newFile':
      if (catalog.value.roots.bp !== undefined) return studio.value?.newObject('item');
      if (sections.value.includes('assets')) return studio.value?.newObject('particle');
      break;
    case 'saveAs': if (current.value?.model) await dialogs.value?.promptFile(current.value); break;
    case 'save': {
      if (projectSave.saving.value) break;
      native.commitAction?.();
      try { await projectSave.save(); }
      catch (reason) {
        const message=errorMessage(reason);
        // A partial save already logged each failed file separately.
        if (typeof message==='string'||message.key!=='documents.partial') log(message,'error');
        emit('notify', message);
      }
      break;
    }
    case 'saveFile': if (ui.path ? await ui.save() : resourceNative.active && inspectedResourceDoc.value?.dirty ? await save(inspectedResourceDoc.value) : current.value?.dirty && await save()) await refresh(); break;
    case 'reload': await reload(resourceNative.active ? inspectedResourceDoc.value : undefined); break;
    case 'closeTab': await close(); break;
    case 'closeOthers': case 'closeFiles': {
      const keep = id === 'closeOthers' ? current.value : undefined;
      for (const file of [...visibleFiles.value]) {
        if (file !== keep && !await close(file)) break;
      }
      break;
    }
    case 'locate': {
      if (!entry.value) break;
      clearInspection();
      resourceQuery.value = '';
      show('resources');
      await locate(selected.value, true);
      break;
    }
    case 'nextTab': case 'prevTab': {
      if (visibleFiles.value.length < 2) break;
      const index = visibleFiles.value.findIndex(file => file.path === selected.value);
      await select(visibleFiles.value[(index + (id === 'nextTab' ? 1 : -1) + visibleFiles.value.length) % visibleFiles.value.length].path);
      break;
    }
    case 'primaryPanel': toggle('resources'); break;
    case 'inspector': case 'agent': case 'console': toggle(id); break;
    case 'reset': reset(); break;
    case 'refresh':
      await window.desktop.projectHistory(props.session,'refresh');
      projectActions.schedule();
      docs.reindex(); previewGeneration.value++; assetRevision.value++;
      await Promise.all([refresh(), checkDisk()]);
      previews.recheck();
      break;
    case 'filter': {
      show('resources');
      await nextTick();
      library.value?.focus();
      break;
    }
    case 'wrap': wrap.value = !wrap.value; break;
    default:
      if (resourceNative.active && inspectedResourceDoc.value && (id === 'undo' || id === 'redo')) {
        docs.undoDocument(inspectedResourceDoc.value, id);
        return;
      }
      if (current.value?.pixels) return current.value.pixels.command(id);
      if(native.linkedHistory&&(id==='undo'||id==='redo'))return native.undoLinked(id);
      if(ui.path&&(id==='undo'||id==='redo')){await ui[id]();break}
      if (mob.active && mob.run(id)) return;
      if (behavior.active && behavior.command(id)) return;
      if (controller.active && controller.action(id)) return;
      if (workshop.active && workshop.action(id)) return;
      if (animation.active && animation.action(id)) return;
      if ((native.visual || visual.value || mob.active || blockPreview.value || particle.value || lootVisual.value || tradeVisual.value || recipeVisual.value || behavior.active || controller.active || animation.active || workshop.active) && !['undo', 'redo'].includes(id)) showSource();
      run(id);
  }
}
function leaveBlocker() {
  if (projectActions.working.value) return msg('workbench.busy');
  if (props.projectSettings?.dirty || props.projectSettings?.busy) return msg('close.settings');
  if (game.busy.value || runTarget.value?.busy) return msg('close.runtime');
  if (projectSave.saving.value) return msg('close.save');
  if (organizing.value || folders.value?.busy) return msg('close.files');
  if (localization.value?.busy) return msg('close.language');
  if (localization.value?.dirty) { localization.value.show(); return msg('workbench.languages'); }
  if (dialogs.value?.busy) return msg('close.copy');
  if (bindingBusy.value) return msg('close.binding');
  if (importing.value || studio.value?.busy) return msg('close.assets');
}
async function leaveProject() {
  const pending = commitTreeRename();
  if (pending && !await pending) return false;
  // Until the async component mounts there is no scene or draft to confirm.
  if (scene.value && !studio3D.value) scene.value = false;
  if (scene.value && !studio3D.value?.leave()) { notify(msg('close.scene')); return false; }
  docs.commitInspector();
  const issue = leaveBlocker();
  if (issue) { notify(issue); return false; }
  const first = writes.pending.values().next().value;
  if (first) {
    const failures = await docs.waitForWrite(writes.flush(false), first.path);
    if (!failures) return false;
    failedWrites.value = failures;
    if (failures.length) return false;
  }
  if (!await canLeave()) return false;
  // The independent window stays interactive during document confirmations.
  if (scene.value && !studio3D.value?.leave()) { notify(msg('close.scene')); return false; }
  const late = leaveBlocker();
  if (late || writes.pending.size) { notify(late ?? msg('close.save')); return false; }
  return true;
}
async function scriptContext(){
  const script=entry.value?.kind==='script'?current.value?.path:undefined;
  const platform=script?catalog.value.platforms?.find(r=>r.path===script):undefined;
  const symbol=script?docs.apiSymbol():Promise.resolve('');
  const bp=catalog.value.roots.bp;
  const target:import('../electron/application/scriptHelp').ReferenceTarget={
    version:props.project.version,beta:props.project.experiments?.betaApis
  };
  let warning=false;
  if(bp!==undefined&&!props.project.generatedPacks){
    const path=bp+'manifest.json';
    try{
      const source=files.find(f=>f.path===path)?.model?.getValue()??(await window.desktop.readDocument(props.session,path)).content;
      const deps:unknown=documentJson(path,source).dependencies;
      if(deps!==undefined&&!Array.isArray(deps))warning=true;
      if(Array.isArray(deps))for(const row of deps){
        const name:unknown=row?.module_name,version:unknown=row?.version;
        if(typeof name!=='string'||!/^@minecraft\/[a-z-]{1,48}$/.test(name)||name==='@minecraft/server'||name==='@minecraft/server-ui')continue;
        if(typeof version==='string'&&version&&version.length<=64&&(target.extra?.length??0)<16)
          (target.extra??=[]).push({module_name:name,version});
        else warning=true;
      }
      if(Array.isArray(deps))for(const key of ['server','ui'] as const){
        const pins=deps.filter(row=>row?.module_name===(key==='server'?'@minecraft/server':'@minecraft/server-ui'));
        if(!pins.length)continue;
        const version:unknown=pins[0].version;
        if(pins.length===1&&typeof version==='string'&&version.length>0&&version.length<=64)target[key]=version;
        else warning=true;
      }
    }catch{warning=true;}
  }
  return {target,warning,symbol:await symbol,scope:script?platform?.scope??'bedrock' as const:undefined,loaders:platform?.loaders};
}
defineExpose({ command, state, canLeave: leaveProject, reportError, scriptContext });
</script>

<template>
  <WorldStudio v-if="scene" ref="studio3D" :session="session" :project="project.path" :world="!!catalog.roots.world"
    :catalog="catalog" @failure="notify(msg('scene.failed'))" @close="scene=false"/>
  <main class="workbench" :inert="leaving || projectActions.changing.value" tabindex="-1" :aria-busy="projectSave.saving.value || bindingBusy || !!organizing || projectActions.working.value" :aria-label="t('workbench.main')" @dragover.capture="routeFiles" @drop.capture="routeFiles"
        @dragleave="!$event.relatedTarget && (dragging = false)">
    <LDockLayout v-model="layout" :tabs="tabs" :label="t('workbench.panels')">
      <template #default="{ tab, group }">
        <Library v-if="tab.id === 'resources'" ref="library" @platform="platformDialog?.show($event)" :project-path="project.path" :project-name="project.name" @import="importFiles"
                 :folders="folders" :apply="applyFolder" :rename="renameResource" @notify="notify" v-model:query="resourceQuery" :catalog="catalog" :dirty="dirty"
                 :active-name="!inspected && !inspectedResource ? item?.name : undefined" :selected="inspected?.path ?? inspectedResource?.path ?? selected"
                 @dragstart="beginAssetDrag"
                 @dragend="faceEditing.end" @open="libraryOpen" @command="command" @extension="runPlugin" @manage="manageAsset"/>
        <UISceneTree v-else-if="tab.id==='uiScene'&&ui.screen" ref="uiTree" :key="selected" :ui="ui" :locked="native.locked||!native.data"
          @save="command('saveFile')"/>
        <section v-else-if="tab.id === 'editor'" class="workspace" :aria-label="t('workbench.area')" @pointerdown="clearInspection">
          <div v-if="visibleFiles.length || saveSummary" class="document-bar" :aria-busy="state.projectSaving || bindingBusy">
            <LMenu v-if="visibleFiles.length" class="tab-context" :items="tabActions" :label="t('workbench.actions')" @select="emit('command', $event)">
              <template #trigger="{ openAt }">
                <div ref="tabStrip" class="tab-scroll" @wheel="scrollTabs" @click.capture="clearInspection"
                     @pointerover="hoveredTab = tabPath($event) ?? ''" @pointerleave="hoveredTab = ''"
                     @vue:unmounted="hoveredTab = ''"
                     @mousedown.middle.prevent @auxclick.middle.prevent.stop="closeTab"
                     @contextmenu.prevent="tabContext($event, openAt)">
                  <LTabs v-tab-anchors :label="t('workbench.tabs')" :model-value="selected" :tabs="docTabs"
                         @update:tabs="reorder" @update:model-value="select"/>
                  <template v-for="(item,index) in docTabs" :key="'icon:'+item.value">
                    <span v-if="item.icon" class="tab-icon" :style="{positionAnchor:'--doc-tab-'+index}">
                      <EntityIcon v-if="item.entity"/>
                      <LIcon v-else :name="item.icon"/>
                    </span>
                  </template>
                  <button v-for="(item, index) in docTabs" :key="item.value" type="button" class="tab-close"
                          :class="{ visible: hoveredTab === item.value }"
                          :style="{ positionAnchor: '--doc-tab-' + index }" :data-value="item.value"
                          :aria-label="t('workbench.close', { path: item.value })" :tabindex="selected === item.value ? 0 : -1"
                          @mousedown.left.prevent @click.stop="closeTab">
                    <LIcon name="close"/>
                  </button>
                </div>
              </template>
            </LMenu>
            <div class="document-tools">
              <template v-if="failedBinding&&failedBinding.resource===current?.path">
                <LButton variant="subtle" icon="reset" icon-only class="retry-binding" :label="t('components.retryBinding')"
                         :title="t('components.retryBinding')+' / '+display(failedBinding.reason)"
                         :disabled="binding||state.projectSaving" @click="failedBinding.retry()"/>
                <LButton icon="close" variant="subtle" icon-only :label="t('common.cancel')"
                         :title="t('common.cancel')" @click="failedBinding=undefined"/>
              </template>
              <LButton v-if="saveSummary" data-save-issues variant="subtle" class="save-issues" icon="alert"
                       :title="saveSummary" :label="t('components.savePending')+' / '+saveSummary"
                       @click="show('problems')"><span role="status">{{ saveResources }}</span></LButton>
              <LButton variant="subtle" icon="save" icon-only :label="t('commands.saveProject')"
                       :data-retry-save="saveSummary?'':undefined" :title="saveSummary?t('components.retrySave'):undefined"
                       :disabled="!state.projectDirty&&!saveSummary || state.projectSaving" @click="command('save')"/>
              <LMenu v-if="visibleFiles.length" :label="t('workbench.tabs')" :items="fileMenu" @select="select">
                <template #trigger="{ opened, controls, toggle: toggleMenu }">
                  <LButton variant="subtle" icon="chevronDown" icon-only :label="t('workbench.documents')" aria-haspopup="menu"
                           :aria-expanded="opened" :aria-controls="controls" @click="toggleMenu"/>
                </template>
              </LMenu>
            </div>
          </div>
          <div v-if="current && ((!current.pixels && !modeling) || current.external || actor || (modeling && !tools.inspector))" class="breadcrumb">
            <div v-if="current.external" class="conflict" role="alert" :title="t('workbench.changed')">
              <LIcon name="alert"/><span>{{ t('workbench.changed') }}</span>
              <LButton v-if="current.model" variant="subtle" @click="command('saveAs')">{{ t('commands.saveAs') }}</LButton>
              <LButton variant="subtle" @click="emit('command', 'reload')">{{ t('workbench.reload') }}</LButton>
            </div>
            <LButton v-if="actor" variant="subtle" data-return-entity class="actor-return" icon="chevronRight"
              :label="t('mob.return')+' / '+actor.id" :title="t('mob.return')+' / '+actor.id" @click="returnToActor"><span>{{ actor.id }}</span></LButton>
            <EntityIcon v-if="entry?.kind === 'entity'"/>
            <LIcon v-else :name="particle ? 'star' : visual ? 'layers' : current.model ? 'code' : 'color'"/>
            <span :title="entry && resourceTitle(entry)">{{ entry?.editorName || particle?.identifier || (visual ? (item?.id || entry?.label) : displayPath(virtualName(current.path)).split('/').join('  /  ')) }}</span>
            <LButton v-if="native.kind && !inspectorOnly(native.kind) && (native.kind!=='camera'||native.data?.body?.inherit_from==='minecraft:free')" variant="subtle" data-native-mode class="source-switch"
                     :title="native.kind==='structure'?t('native.rawNBT'):undefined"
                     @click="current.sourceMode ? current.sourceMode=false : showSource()">
              <LIcon :name="current.sourceMode?'layers':'code'"/>
              {{ t(current.sourceMode?'workbench.visual':native.kind==='structure'?'native.sourceNBT':'workbench.source') }}
            </LButton>
            <LButton v-if="entry?.kind==='entity' || isController(entry?.kind) || entry?.kind==='behaviorAnimation' || entry?.kind === 'loot' || entry?.kind === 'trade' || entry?.kind === 'recipe'" variant="subtle" class="source-switch"
                     @click="current.sourceMode ? current.sourceMode = false : showSource()">
              <LIcon :name="current.sourceMode ? 'layers' : 'code'"/>{{ current.sourceMode ? t('workbench.visual') : t('workbench.source') }}
            </LButton>
            <LButton v-if="entry?.kind==='model'" variant="subtle" class="source-switch" icon-only
              :icon="workshop.active?'code':'vector3'" :label="t(workshop.active?'workbench.source':'voxel.edit')"
              :title="t(workshop.active?'workbench.source':'voxel.edit')" @click="workshop.active ? showSource() : current.sourceMode=false"/>
            <LButton v-if="entry?.kind === 'animation'" variant="subtle" class="source-switch" icon-only
              :icon="animation.active?'code':'eye'" :label="t(animation.active?'workbench.source':'workbench.visual')"
              :title="t(animation.active?'workbench.source':'workbench.visual')" @click="animation.active ? showSource() : current.sourceMode=false"/>
            <LButton v-if="particle && /^[a-z0-9_.-]+:[a-z0-9_.-]+$/.test(particle.identifier)" variant="subtle" icon-only icon="copy"
                     :label="t('particlePreview.command')" :title="t('particlePreview.command')" @click="copyParticleCommand"/>
            <LButton v-if="entry?.kind === 'item' || entry?.kind === 'particle'" variant="subtle" class="source-switch"
                    @click="visual || particle ? showSource() : current.sourceMode = false">
              <LIcon :name="visual || particle ? 'code' : 'eye'"/>{{ visual || particle ? t('workbench.source') : t('workbench.visual') }}
            </LButton>
            <LButton v-if="entry?.kind === 'block'" variant="subtle" class="source-switch block-preview-toggle"
                     :aria-pressed="!!blockPreview" @click="blockPreview ? showSource() : current.sourceMode = false">
              <LIcon :name="blockPreview ? 'code' : 'layers'"/>{{ blockPreview ? t('workbench.source') : t('workbench.previewBlock') }}
            </LButton>
          </div>
          <PixelWorkspace v-if="current?.pixels" :key="selected" :model="current.pixels"/>
          <EntityWorkspace v-if="mob.active" :key="selected" :editor="mob"/>
          <BehaviorWorkspace v-if="behavior.active" :key="selected" :editor="behavior" @source="showSource"/>
          <ControllerWorkspace v-if="controller.active" :key="selected" :session="session" :editor="controller" @source="showSource"/>
          <KeepAlive>
            <AnimationTracks v-if="animation.active||workshop.active" :session="session" :editor="animation" :workshop="workshop" @new-motion="newModelMotion" @source="showSource"/>
          </KeepAlive>
          <KeepAlive>
          <Preview v-if="(visual && !parsed.error) || blockPreview || particle" :session="session" :resource="selected" :draft="modelDraft" :particle="particle" :theme="theme"
                   :png="visual ? png : undefined" :icon-path="iconPath" :png-hash="pngHash" :model="model?.path" :model-id="model?.id"
                   :material="model?.texture" :standalone="false"
                   :attachment="model?.attachment" :item="item" :block="blockPreview"
                   :face="blockFace" @select-face="selectBlockFace"/>
          </KeepAlive>
          <div v-if="visual && parsed.error" class="invalid-item"><p>{{ display(parsed.error) }}</p></div>
          <LootWorkspace v-if="lootVisual && lootBoard" :key="selected" :board="lootBoard"
                         @inspect="clearInspection(); show('inspector')" @source="showSource"/>
          <div v-else-if="lootVisual && lootError" class="invalid-item">
            <p>{{ display(lootError) }}</p><LButton icon="code" @click="showSource">{{ t('loot.source') }}</LButton>
          </div>
          <TradeWorkspace v-if="tradeVisual && tradeBoard" :key="selected" :board="tradeBoard"
                          @inspect="clearInspection(); show('inspector')" @source="showSource"/>
          <div v-else-if="tradeVisual && tradeError" class="invalid-item">
            <p>{{ display(tradeError) }}</p><LButton icon="code" @click="showSource">{{ t('loot.source') }}</LButton>
          </div>
          <RecipeWorkspace v-if="recipeVisual && recipeBoard" :key="selected" @source="showSource"/>
          <div v-else-if="recipeVisual && recipeError" class="invalid-item">
            <p>{{ display(recipeError) }}</p><LButton icon="code" @click="showSource">{{ t('recipe.source') }}</LButton>
          </div>
          <UIWorkspace v-if="ui.screen" :key="selected" @create-defs="studio?.newNative('uiDefs',undefined,native.id)" @open="openReference" :ui="ui" :editor="native" @source="showSource" @scene="show('uiScene')"
            @rename="renameUISelection" @inspector="show('inspector')"/>
          <div v-else-if="embedded" :ref="mountScene" class="structure-host"/>
          <NativeWorkspace v-else-if="native.visual" :key="selected" :editor="native" :ui="ui" @open="openReference" @source="showSource"/>
          <div v-show="current?.model && !native.visual && !visual && !blockPreview && !particle && !lootVisual && !tradeVisual && !recipeVisual && !mob.active && !behavior.active && !controller.active && !animation.active && !workshop.active" :ref="mount" class="code-surface"/>
        </section>
        <AgentPanel v-else-if="tab.id === 'agent'" :agent="agent" :active="group.active === tab.id"/>
        <div v-else-if="tab.id==='inspector'" v-inspector-feedback class="inspector-body">
          <strong v-if="!current?.pixels && !inspected && !resourceNative.active && !native.active && entry?.editorName"
                  class="resource-heading" :title="resourceTitle(entry)">{{ entry.label }}</strong>
          <AssetInspector v-if="inspected" :key="inspected.kind==='model'?'model':inspected.path" :session="session"
                          :entry="inspected" :catalog="catalog" :disk="assetDisk" :error="assetError"
                          :busy="binding || importing" :bindable="!!item && !current?.external" :bound="iconPath === inspectedPath"
                          @close="clearInspection" @open="openObject" @locate="locateAsset($event,false)" @bind="bindSlot('icon',$event)" :reimport="reimport"/>
          <NativeInspector v-else-if="resourceNative.active" :key="'res:'+inspectedResourcePath" :editor="resourceNative" :ui="resourceUI" :target="project.version"
            resource-only :dirty="!!inspectedResourceDoc?.dirty" :external="!!inspectedResourceDoc?.external"
            @close="clearInspection" @reload="inspectedResourceDoc && reload(inspectedResourceDoc)"
            @open="openReference" @source="openResourceSource(inspectedResourcePath)"
            @create="(kind,target)=>studio?.newNative(kind,undefined,target)"/>
          <AssetInspector v-else-if="current?.pixels && entry" :key="selected" :session="session" :entry="entry"
                          :catalog="catalog" :disk="current.disk" error="" :bindable="false" :bound="false" :reimport="reimport"
                          :busy="binding || importing || current.dirty || current.external || current.saving || current.pixels.busy">
            <PixelInspector :model="current.pixels"/>
          </AssetInspector>
          <aside v-else-if="current?.pixels" class="inspector"><PixelInspector :model="current.pixels"/></aside>
          <NativeInspector v-else-if="native.active" :key="selected" :editor="native" :ui="ui" :target="project.version"
            :reverse="folders?.reverseAction(selected)" @move="relocateNative" @reverse="folders?.reverseMove()"
            @open="openReference" @source="showSource" @create="(kind,target)=>native.kind==='biome'&&kind==='featureRule'?studio?.newNative(kind,undefined,undefined,undefined,target):studio?.newNative(kind,undefined,target,native.kind==='fog'?target:undefined)">
            <div v-if="embedded" ref="selectionHost" class="structure-selection" data-selected-properties/>
            <StructureInspector v-if="native.kind==='structure'&&native.data?.data?.palette" :selected="sceneEditor?.selectedRecord" :editor="native" :view="native.data!.data" :actor="sceneEditor?.actor"
              @actor="sceneEditor?.locateActor($event)" @locate="sceneEditor?.locate($event)"/>
          </NativeInspector>
          <RecipeInspector v-else-if="recipeVisual && recipeBoard" :key="selected"/>
          <TradeInspector v-else-if="tradeVisual && tradeBoard" :key="selected" :board="tradeBoard" @source="showSource"/>
          <LootInspector v-else-if="lootVisual && lootBoard" :key="selected" :board="lootBoard" @source="showSource"/>
          <BehaviorInspector v-else-if="behavior.active" :key="selected" :editor="behavior"/>
          <ControllerInspector v-else-if="controller.active" :key="selected" :editor="controller"
                               @source="showSource" @locate="(path,clip)=>clip?openReference(path,clip):locateAsset(path,false)"/>
          <ModelInspector v-else-if="workshop.active" :editor="workshop" @open="openObject" @locate="locateAsset($event,false)"
            @new-motion="newModelMotion" @source="showSource"/>
          <AnimationInspector v-else-if="animation.active" :editor="animation" @source="showSource" @locate="locateAsset($event,false)"/>
          <PackInspector v-else-if="current?.packSettings" :project="project" :key="selected" :doc="current"
            :catalog="catalog" :session="session" :files="files" @edit="docs.editJson" @open="nativeSource($event,true)"
            @replace="docs.replaceJson" @resource="openObject" @copied="ready"/>
          <WorldLinks v-else-if="current && !current.sourceMode && entry?.kind === 'packs' && /^world_/.test(current.path)"
                      :doc="current" @edit="docs.editJson"/>
          <ItemInspector v-else-if="item && current" :item="item" :png="png" :path="iconPath"
                         :shared="catalog.commonItems?.includes(item.id)" :platform="itemPlatform" :tab-locked="!!dirty.size||savingTab" @java-tab="setJavaTab"
                         :key="selected" :resource="inspectorResource" :order="componentOrder" :resources="catalog.objects" @reorder="saveOrder"
                         :target="project" :model="model?.path" :material="model?.texture" :can-bind="canBind" :locked="current.external || binding"
                         @name="changeName" @localize="localization?.show(item.translation ?? '')" @pick="pick" @bind="bindSlot" @animation="bindAnimation" @locate="locateAsset"
                         @edit="docs.editMany" @source="showSource" @change="property"/>
          <ParticleInspector v-else-if="particle && current" :key="selected" :platform="catalog.platforms?.find(r=>r.path===current?.path)?.scope"
                             :session="session" :data="particle.data" :resource="inspectorResource" :resources="catalog.objects"
                             :rp="catalog.roots.rp" :target="project.version" :order="componentOrder" :locked="current.external || binding"
                             @edit="docs.editMany" @source="showSource" @locate="locateAsset" @reorder="saveOrder"/>
          <BlockInspector v-else-if="blockDraft && current" ref="blockInspector" :key="selected" @platform="platformDialog?.show([$event])"
                          :draft="blockDraft" :catalog="catalog" :target="project" :session="session" :register="registerTerrain"
                          :locked="current.external || current.saving || binding" :order="componentOrder" @reorder="saveOrder"
                          v-model:face="blockFace" v-model:selection="blockSelection" @edit="docs.editComponents" @source="showSource" @create-loot="newLoot"
                          @locate="locateAsset" @localize="localization?.show($event)" @name="changeName" @notify="notify"/>
          <EntityInspector v-else-if="mob.active" :key="selected" :editor="mob" :resource="inspectorResource"
                           :target="project" :order="componentOrder" @edit="docs.editMany" @reorder="saveOrder" @name="changeName"
                           @source="showSource" @localize="localization?.show(entry?.translation)" @locate="openReference"
                           @create="newReference" @reveal="locateAsset($event,false)"/>
          <Inspector v-else-if="current" :key="selected" :resource="inspectorResource"
                     :doc="current" @change="editField">
            <ScriptInspector v-if="!project.generatedPacks&&entry?.kind==='script'&&catalog.roots.bp!==undefined&&!catalog.roots.world&&!current.path.endsWith('.d.ts')"
              :doc="current" :project="project" :session="session" :docs="docs" :catalog="catalog"
              @open="nativeSource($event,true)" @save="command('save')"/>
          </Inspector>
        </div>
        <LogList v-else-if="tab.id === 'problems'" class="problems" :view="problemView" :label="tab.label"
                 :empty="gameState ? t('runtime.filtered') : current ? t('workbench.noDiagnostics') : t('workbench.noProblems')" @notify="emit('notify', $event)">
          <LogTools v-if="gameState" :view="problemView" :status="logStatus" :run="gameState" :runs="runs"
                    :latest="game.controls.value.latest" @latest="game.command('gameLog')"/>
        </LogList>
        <LogList v-else-if="tab.id === 'output'" class="output" :view="outputView" @clear-logs="clearLogs" :label="tab.label"
                 :empty="t('runtime.filtered')" @notify="emit('notify', $event)">
          <LogTools v-if="gameState || runs.length" :view="outputView" :status="logStatus" :run="gameState" :runs="runs"
                    :latest="game.controls.value.latest" @clear-logs="clearLogs" @save="game.saveLog" @latest="game.command('gameLog')"/>
        </LogList>
      </template>
    </LDockLayout>
    <Teleport v-if="embedded&&sceneHost" :to="sceneHost">
      <SceneEditor ref="sceneEditor" :key="selected" :session="session" :project="project.path" :world="false"
        :catalog="native.catalog" :inspector-host="selectionHost" :structure="native.data!.data" :native="native"
        :can-undo="state.undo" :can-redo="state.redo" :project-dirty="current?.dirty"
        @open="openObject" @history="command"/>
    </Teleport>
    <div v-if="dragging" class="drop-overlay"><LIcon name="plus"/>{{ dropFolder ? t('workbench.dropFolder', { path: dropFolder }) : t('workbench.drop') }}</div>
    <RunTarget ref="runTarget" :session="session" :inspect="game.inspect" @saved="game.configured"/>
    <LDialog :model-value="!!failedWrites.length" :title="t('commands.saveProject')" @update:model-value="failedWrites = []">
      <p>{{ t('documents.pendingWrite') }}</p>
      <p v-for="(issue,i) in failedWrites" :key="i">{{ display(issue) }}</p>
      <div class="l-dialog-actions">
        <LButton @click="failedWrites = []">{{ t('common.cancel') }}</LButton>
        <LButton @click="writes.discardFailed(); failedWrites = []">{{ t('documents.discard') }}</LButton>
      </div>
    </LDialog>
    <Localization ref="localization" :session="session" :catalog="catalog" :files="files" :refresh="refresh" :reload="reload" :close-document="close"/>
    <NativeFiles ref="nativeFiles" :roots="catalog.roots" :entries="project.generatedPacks?entries.filter(e=>e.virtualPath):entries" @open="nativeSource"/>
    <FolderDialog ref="folders" :project-name="project.name" :session="session" :catalog="catalog" :files="files"
                  :apply="applyFolder" :move="moveNative" @locate="docs.navigateReference"/>
    <ResourceTemplates ref="templates" :catalog="catalog" @select="(kind, folder) => studio?.newObject(kind, folder)"/>
    <PlatformDialog v-if="catalog.platforms&&catalog.platformRevision!==undefined" ref="platformDialog" :session="session"
      :resources="catalog.platforms" :revision="catalog.platformRevision" :dirty="!!dirty.size" @changed="refresh"/>
    <StudioDialog ref="studio" :platform-filter="library?.platform" :refresh="refresh" :project="project" :session="session" :catalog="catalog" :catalog-state="catalogState" :files="files" :entries="entries" :ready="ready" @notify="notify" @problem="reportStudio" @review="reportPackage" @locate="locateIssue"/>
    <TexturePicker v-model="picking" :model="pickerSlot === 'model'" :textures="pickerSlot === 'model' ? models : textures" :session="session"
                   :active="pickerSlot === 'model' ? model?.path : pickerSlot === 'material' ? model?.texture : iconPath" :material-for="pendingModel" @choose="chooseAsset"/>
    <EditorDialogs ref="dialogs" :save-as="saveCopy" :address="virtualName" @saved="focus"/>
  </main>
</template>
