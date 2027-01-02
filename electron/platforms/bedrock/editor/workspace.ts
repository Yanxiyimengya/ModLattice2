import { platformEntries } from '../workspace/scopes';
import { targetProfiles } from '../workspace/targetProfiles';
import { templateScope } from '../../../application/itemTargets';
import { sessionRead } from '../../../application/sessionRead';
import { desktopFailure } from '../../../composition/ipc/failure';
import type { Desktop, ProjectInfo, ProjectSession } from '../../../api';
import type { NativeProject } from '../../../application/nativeProject';
import type { ProjectProvider } from '../../../workspace';
import type { projectMonitor } from '../../../hosts/application/monitor';
import { withMoves } from '../../../hosts/application/writes';
import { readDisk } from './disk';
import { digest, projectFile } from '../../../files';
import { moveAssets, planMove } from '../references/move';
import type { ResourceSave, TextureBinding } from '../references/textures';
import { documentOperations, savedScriptScopes } from './documents';
import type { EditorContext } from './editorContext';
import { agentOperations } from './agentOperations';
import { LanguageClient } from '../language/client';
import { lootResources } from '../loot/resources';
import {stockPreview} from '../items/overrideSource';
import {importOriginal} from '../assets';
import { Runtime } from '../runtime/session';
import type { RuntimeEvent, TargetId } from '../../../runtime/protocol';
import type { Publication } from '../../../language/protocol';
import { failure } from '../../../i18n';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { updateAttachment } from '../attachments';
import {LanguageHistory} from '../native/languageSync';
import { languageChanges } from '../localization';
import {projectLocalizationView,projectLocalizationChanges,ProjectLanguageHistory} from '../projectLocalization';
import { commit, conflict, type Change } from '../../../changes';
import { ReferenceIndex } from '../references';
import { TextureBindings } from '../references/atlas';
import {biomeDrafts} from '../native/biomeDocument';
import { deletionBaseline } from '../folders';
import { buildCatalog } from '../catalog';
import { planOrganization,organizeLibrary, newContent, registerIcon, importAsset, importAssets, originalAsset, changeAsset } from '../assets';
import {planOverride} from '../native/subpackCopy';
import { createSharedItem } from '../items/shared';

type Operations=Pick<Desktop,'runtime'|'language'|'readDocument'|'readPixels'|'savePixels'|'scriptImports'|'saveScripts'|'saveDocument'|
  'catalog'|'lootResources'|'stockItemPreview'|'createContent'|'importOriginal'|'copySubpack'|'languageSync'|
  'saveLanguages'|'projectLocalization'|'saveProjectLocalization'|'projectLanguageSync'|'organize'|'updateAttachment'|'registerIcon'|'registerTerrain'|'importAsset'|'importAssets'|'originalAsset'|
  'changeAsset'|'moveAssets'|'reviewMove'|'references'>;

interface WorkspaceSession {
  readonly runtimeAdapters?:readonly import('../../../runtime/adapter').RuntimeAdapter<AbortSignal>[];
  readonly provider:ProjectProvider;
  readonly userData:string;
  readonly session:ProjectSession|undefined;
  readonly native:NativeProject|undefined;
  readonly epoch:number;
  readonly signal:AbortSignal;
  readonly queue:Promise<void>;
  readonly watching:ReturnType<typeof projectMonitor>;
  publish(event:Publication):void;
  report(event:RuntimeEvent):void;
  openLog?(file:string):Promise<void>;
  rememberProject(info:ProjectInfo):Promise<unknown>;
  serialized<T>(operation:()=>Promise<T>):Promise<T>;
  root(id:string):string;
  requireWorkbench(id:string):string;
  project(id:string,editor?:boolean):Promise<ProjectInfo>;
  invalidate(relative?:string):void;
}

// The application owns session identity, host permissions and the write queue.
// All domain indexes are scoped to this workbench and reset together.
export function createWorkbench(current:WorkspaceSession) {
  const {provider,userData,publish,report,rememberProject,serialized,root,requireWorkbench,project,invalidate,watching}=current;
  const runtime = new Runtime(userData, report, undefined, current.openLog);
  for(const adapter of current.runtimeAdapters??[])runtime.register(adapter);
  let runtimeEpoch = 0, runtimePending = 0;
  function stopRuntime() {
    runtimeEpoch++;
    runtime.dispose();
  }
  let language: LanguageClient | undefined;
  // Reuse the last catalog already supplied to this editor. Authoritative
  // reads and writes still go through projectFile and the document owner.
  let indexed: Awaited<ReturnType<Operations['catalog']>> | undefined;
  let references = new ReferenceIndex();
  let languageHistory = new LanguageHistory();
  let projectLanguageHistory=new ProjectLanguageHistory();
  let bindings = new TextureBindings();
  function companionFiles(info:ProjectInfo, changes:Change[]):ResourceSave['files'] {
    return changes.map(({file,hash,data})=>({
      path:path.relative(info.path,file).split(path.sep).join('/'), hash, nextHash:data ? digest(data) : null
    }));
  }
  // Preview and commit share the native dependency planner. These operations
  // are host-only. The renderer cannot supply replacement atlas contents.
  const itemResources = {
    atlas: (id:string, relative:string, type:'icon'|'terrain', expected:string|null,
      review?:{binding:TextureBinding;files:ResourceSave['files'];guard:()=>Promise<void>})=>serialized(async()=>{
      const info=await project(id);
      await references.sync(info);
      const {binding}=await bindings.inspect(info,references.roots,relative,expected,type);
      if (review && !isDeepStrictEqual(binding,review.binding)) throw conflict();
      let files:ResourceSave['files']=[];
      if (binding.pending) {
        await bindings.register(info,references.roots,relative,expected,type,false,binding,{
          preview:!review,inspect:changes=>{
            files=companionFiles(info,changes);
            if (review && !isDeepStrictEqual(files,review.files)) throw conflict();
          },
          guard:async()=>{await references.verify(info);await review!.guard();}
        });
        if (review) invalidate();
      }
      return {binding,files};
    }),
    icon: (id:string, relative:string, expected:string|null, key?:string) => serialized(async () => {
      const info=await project(id);
      return (await bindings.inspect(info,references.roots,relative,expected,'icon',key)).binding;
    }),
    stage: (id:string, icon:TextureBinding) => serialized(async () => {
      const info=await project(id);
      await bindings.register(info,references.roots,icon.path,icon.atlasHash,'icon',true,icon);
      indexed=undefined;
    }),
    preview: (id:string, relative:string, text:string, icon:TextureBinding|null) => serialized(async () => {
      const info=await project(id);
      await references.sync(info,undefined,true,!!watching.active);
      const next=references.parse(relative,text);
      if (next.kind!=='item') throw conflict();
      references.guard(next);
      const plan=await bindings.plan(info,references,new Set([relative]),next,false,{preview:true,icon});
      return companionFiles(info,plan.changes);
    }),
  };
  const context:EditorContext={
    serialized,root,requireWorkbench,project,companionFiles,invalidate,
    get owner(){return current.native;},
    get references(){return references;},
    get bindings(){return bindings;},
    get languageHistory(){return languageHistory;},
    get epoch(){return current.epoch;},
    get watching(){return !!watching.active;},
  };
  const api:Operations={
    runtime: async (id, request) => {
      requireWorkbench(id);
      // Cancellation must reach the task while it owns the workspace queue.
      // Controls remain available even after project metadata has changed.
      if (['cancel','stop','stopLogs','exit','current'].includes(request.type))
        return runtime.handle(id, current.session!.project, request);
      const owner = current.native;
      if (request.type === 'inspect') return runtime.handle(id, owner?.runtimeView ?? current.session!.project, request);
      const epoch = runtimeEpoch, generation = owner?.runtime.generation;
      runtimePending++;
      try {
        return await serialized(async () => {
          const info = await project(id);
          if (epoch !== runtimeEpoch || current.native !== owner) throw failure('errors.closed');
          if (owner?.runtime.generation !== generation) throw failure('project.runtimeStale');
          const input = owner?.runtimeView ?? info;
          if (request.type === 'build' || request.type === 'run' || request.type === 'deploy') {
            const pin = request.context;
            if (pin && (pin.profile !== owner?.runtime.profile || pin.generation !== generation || pin.revision !== owner.revision))
              throw failure('project.runtimeStale');
            if (owner) return runtime.handle(id, input, {...request, context:{
              profile:owner.runtime.profile, generation:owner.runtime.generation, revision:owner.revision,
            }});
          }
          return runtime.handle(id, input, request);
        });
      } finally { runtimePending--; }
    },
    async language(id, message) {
      requireWorkbench(id);
      language ??= new LanguageClient(current.session!, publish,()=>savedScriptScopes(current.native));
      return language.send(message);
    },
    lootResources: async id => {
      const info = await project(id);
      const library = await lootResources(info, await runtime.dependencyFolders(info));
      root(id);
      return library;
    },
    stockItemPreview:async (id,name)=>{
      const result=await stockPreview(await project(id),name);
      root(id);
      return result;
    },
    catalog(id) {
      return sessionRead(current, id, async signal => {
        const generation = current.epoch;
        const info = await project(id);
        const native = await references.catalog(info, signal, false, !!watching.active && !references.fresh);
        signal.throwIfAborted();
        bindings.pending(native);
        if (language) {
          const pending=native.pendingTextures??[];
          language.setDraftIcons(
            Object.fromEntries(pending.filter(row=>row.type==='icon').map(row=>[row.key,row.path])),
            Object.fromEntries(pending.filter(row=>row.type==='terrain').map(row=>[row.key,row.path])));
        }
        // Only changes observed before this read are covered, even if a later
        // native event was delivered while the catalog was being built.
        const commonItems=current.native && !native.roots.world && native.roots.bp!==undefined && native.roots.rp!==undefined
          ? [...current.native.store.snapshot.content.values()].flatMap(row=>
              row.kind==='item' && row.properties.scope==='common' && row.key ? [row.key] : [])
          : undefined;
        const snapshot=commonItems&&current.native?.store.snapshot;
        const fs=current.native?.vfs;
        const address=<T extends {path:string}>(row:T)=>({...row,virtualPath:fs?.path(row.path)});
        const catalog = { ...native, objects:native.objects.map(address), commonItems,platforms:snapshot&&platformEntries(snapshot),platformRevision:snapshot?.revision,
          blockedJavaProfiles:snapshot&&targetProfiles(snapshot).blocked,entries: references.entries.map(address), revision: generation };
        if(language&&catalog.platforms&&current.session?.id===id&&generation===current.epoch)
          language.setScopes(new Map(catalog.platforms.filter(r=>r.kind==='script').map(r=>[r.path,r.scope])));
        signal.throwIfAborted();
        if (current.session?.id === id && watching.active && generation === current.epoch) indexed = catalog;
        return catalog;
      });
    },
    references: (id, input) => serialized(async () => {
      const info = await project(id);
      if (!Array.isArray(input?.paths) || !input.paths.length || input.paths.length>30000 ||
          input.drafts && (!Array.isArray(input.drafts) || input.drafts.some(d=>typeof d?.text!=='string' || d.text.length>4194304)))
        throw failure('errors.relative');
      if (!watching.active || !references.fresh) await references.sync(info,undefined,true,!!watching.active);
      if(input.drafts?.length)input={...input,drafts:input.drafts.flatMap(d=>biomeDrafts(d.path,d.text))};
      const excluded = new Set(input.paths);
      for (const p of excluded) if (!references.graph.files.has(p)) throw failure('errors.gone');
      if(input.deleting&&input.review&&!input.drafts?.length){
        const catalog=await references.catalog(info);
        const selected=catalog.objects.filter(e=>excluded.has(e.path));
        if(selected.length!==excluded.size)throw conflict();
        const deleteFiles=[];
        for(const entry of selected){
          const hash=entry.hash??references.hash(entry.path)??(await readDisk(await projectFile(info.path,entry.path))).hash;
          deleteFiles.push({path:entry.path,hash});
        }
        const {report,removal}=await planOrganization(info,catalog,{op:'delete',deleteFiles,
          expected:deletionBaseline(catalog,selected)},references,bindings,true,current.native);
        if(!report||!removal)throw conflict();
        return {...report,removal};
      }
      if (input.deleting && input.paths.some(p=>['item','entity','biome'].includes(references.graph.files.get(p)!.kind))) {
        const cat = await buildCatalog(info,references.entries,undefined,references);
        const selected = cat.objects.filter(e=>excluded.has(e.path));
        for (const item of deletionBaseline(cat,selected).attachments) excluded.add(item.path);
      }
      const report = references.query(input, input.deleting ? excluded : new Set(),
        input.drafts?.length ? drafts=>bindings.overlay(references,drafts) : undefined);
      await bindings.classify(info.path,references,report);
      return report;
    }),
    languageSync:(id,pack,action,stamp)=>serialized(async()=>{
      const info=await project(id);
      const catalog=await references.catalog(info);
      const {review,changes}=await languageHistory.plan(info.path,catalog,pack,action);
      if (stamp===undefined) return review;
      if (!changes.length || review.stamp!==stamp) throw conflict();
      for (const row of changes) {
        const relative=path.relative(info.path,row.file).split(path.sep).join('/');
        if (await projectFile(info.path,relative,row.hash===null)!==row.file) throw conflict();
      }
      await commit(changes,async()=>{await references.verify(info);await project(id);});
      languageHistory.committed(changes);
      invalidate();
      void language?.send({type:'refresh'}).catch(()=>{});
      return review;
    }),
    projectLocalization:id=>serialized(async()=>{
      const info=await project(id);const native=current.native;
      if(!native)throw failure('errors.tableWrite');
      const base=native.store.snapshot,cat=await references.catalog(info);
      if(native.store.snapshot!==base)throw conflict();
      return projectLocalizationView(base,cat);
    }),
    saveProjectLocalization:(id,update)=>serialized(async()=>{
      const info=await project(id);const native=current.native;
      if(!native)throw failure('errors.tableWrite');
      const base=native.store.snapshot,cat=await references.catalog(info);
      const changes=await projectLocalizationChanges(info.path,base,cat,update);
      if(native.store.snapshot!==base)throw conflict();
      await commit(changes,async()=>{await references.verify(info);await project(id);if(native.store.snapshot!==base)throw conflict();});
      invalidate();void language?.send({type:'refresh'}).catch(()=>{});
      return changes.map(c=>path.relative(info.path,c.file).split(path.sep).join('/'));
    }),
    projectLanguageSync:(id,action,stamp)=>serialized(async()=>{
      const info=await project(id);const native=current.native;
      if(!native)throw failure('errors.tableWrite');
      const base=native.store.snapshot,cat=await references.catalog(info);
      const {review,changes}=await projectLanguageHistory.plan(info.path,base,cat,action);
      if(stamp===undefined)return review;
      if(review.stamp!==stamp||!changes.length||native.store.snapshot!==base)throw conflict();
      for(const row of changes){const relative=path.relative(info.path,row.file).split(path.sep).join('/');
        if(await projectFile(info.path,relative,row.hash===null)!==row.file)throw conflict();}
      await commit(changes,async()=>{await references.verify(info);await project(id);if(native.store.snapshot!==base)throw conflict();});
      projectLanguageHistory.committed(changes);invalidate();void language?.send({type:'refresh'}).catch(()=>{});
      return review;
    }),
    saveLanguages: (id, update) => serialized(async () => {
      const info = await project(id);
      const changes = await languageChanges(info.path, await references.catalog(info), update);
      await commit(changes);
      invalidate();
      return changes.map(c => path.relative(info.path, c.file).split(path.sep).join('/'));
    }),
    organize: (id, change, baseline) => serialized(async () => {
      await organizeLibrary(await project(id), change, baseline, references, bindings,current.native);
      invalidate();
    }),
    createContent: (id, input) => serialized(async () => {
      root(id);
      await watching.flush();
      const info=await project(id);
      const scope=current.native&&input.kind==='item'&&!input.overrideItem&&input.source===undefined
        ?templateScope(input.creationScope??info.defaultScope,'item',input.itemPreset):undefined;
      const file=scope&&scope!=='bedrock'
        ?await createSharedItem(current.native,info,{...input,creationScope:scope},await references.catalog(info))
        :await newContent(info,input,references,current.native);
      invalidate(file);
      return file;
    }),
    importOriginal:(id,input)=>serialized(async()=>{
      root(id);
      await watching.flush();
      const file=await importOriginal(await project(id),input,references);
      invalidate(file);
      return file;
    }),
    copySubpack: (id,folder,source,hash,manifestHash) => serialized(async()=>{
      const info=await project(id);
      const plan=await planOverride(info,await references.catalog(info),source,folder);
      const change=plan.changes[0];
      if (plan.reads.get(source)!==hash || plan.reads.get(plan.manifest)!==manifestHash || !change.data) throw conflict();
      if (plan.path.endsWith('.json')) references.guard(references.parse(plan.path,change.data.toString('utf8')));
      if (await projectFile(info.path,plan.path,true)!==change.file) throw conflict();
      await commit(plan.changes,async()=>{
        await references.verify(info);
        await project(id);
        await plan.verifyInputs();
      });
      invalidate();
      void language?.send({type:'refresh'}).catch(()=>{});
      return plan.path;
    }),
    importAssets: (id,offers) => {
      const pending=structuredClone(offers);
      return serialized(async()=>{
        requireWorkbench(id);
        await watching.flush();
        const results=await importAssets(await project(id),pending,references);
        if(results.some(row=>'path' in row))invalidate();
        return results.map(row=>'path' in row?row:{error:desktopFailure('importAssets',[id],row.error)});
      });
    },
    importAsset: (id, input) => serialized(async () => {
      root(id);
      await watching.flush();
      const file = await importAsset(await project(id),input,references,current.native);
      invalidate(file);
      return file;
    }),
    originalAsset: (id, path, hash) => serialized(async () => originalAsset(requireWorkbench(id), path, hash)),
    updateAttachment: (id, binding) => serialized(async () => {
      const file = await updateAttachment(await project(id),binding,references);
      invalidate(file);
      return file;
    }),
    registerIcon: (id, path, hash, draft) => serialized(async () => {
      const key = await registerIcon(await project(id),path,hash,false,bindings,draft);
      if (draft) indexed=undefined;
      else invalidate();
      return key;
    }),
    registerTerrain: (id, path, hash, draft) => serialized(async () => {
      const key = await registerIcon(await project(id),path,hash,true,bindings,draft);
      if (draft) indexed=undefined;
      else invalidate();
      return key;
    }),
    reviewMove:(id,moves,baseline)=>serialized(async()=>
      (await planMove(await project(id),moves,baseline,references,bindings,undefined,true)).review),
    moveAssets: (id,moves,baseline) => serialized(async () => {
      const info = await project(id);
      await withMoves(moves, () => moveAssets(info,moves,baseline,references,bindings));
      invalidate();
      void language?.send({type:'refresh'}).catch(()=>{});
    }),
    changeAsset: (id, path, hash, dest, imports, atlas, terrain) => serialized(async () => {
      const info = await project(id);
      await withMoves(dest ? [{ path, destination: dest }] : [],
        () => changeAsset(info, path, hash, dest, imports, atlas, terrain, references, bindings,current.native));
      invalidate();
    }),
    ...documentOperations(context),
  };
  const agent=agentOperations(context,{
    provider,api,rememberProject,
    refreshLanguage(){ void language?.send({type:'refresh'}).catch(()=>{}); },
    get indexed(){return indexed;},
  });
  return {
    api, agent, itemResources, stopRuntime,
    get language(){return language;},
    get runtimeBusy(){return !!runtimePending || runtime.active;},
    referenceStats:()=>({...references.stats}),
    approveRuntimeFolder(id:string,target:TargetId,dir:string){requireWorkbench(id);runtime.approve(target,dir);},
    invalidate(relative?:string){indexed=undefined;references.invalidate(relative);},
    reset() {
      stopRuntime();
      language?.dispose();
      language=undefined;
      indexed=undefined;
      references=new ReferenceIndex();
      languageHistory=new LanguageHistory();
      projectLanguageHistory=new ProjectLanguageHistory();
      bindings=new TextureBindings();
    },
  };
}
