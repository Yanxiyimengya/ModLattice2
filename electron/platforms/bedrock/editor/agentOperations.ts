import {isOrigin,type Origin,type ArtworkUpdate} from '../../../artwork/workspace';
import { platformEntries } from '../workspace/scopes';
import { targetProfiles } from '../workspace/targetProfiles';
import type { EditorContext } from './editorContext';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Desktop, ProjectInfo, ProjectSettings } from '../../../api';
import type { ArchiveSelection, PackageData } from '../archive';
import { folderChange, planOrganization } from '../assets';
import type { Entry } from '../bedrock';
import { commit, conflict, optional, type Change } from '../../../changes';
import { deletionChanges } from '../deletion';
import { digest, metadataFolder, projectFile } from '../../../files';
import { readDisk } from './disk';
import { clearFileSettings, deletionBaseline, libraryEntry } from '../folders';
import { failure } from '../../../i18n';
import type { LanguageAction, LanguagePack } from '../languages';
import { readStructure } from '../native/structure';
import { structurePath } from '../native/structureView';
import { planMove, type Move } from '../references/move';
import { sourceKind } from '../references/scan';
import type { ResourceSave } from '../references/textures';
import type { ProjectProvider } from '../../../workspace';
import type { DeletionPlan, MovePlan } from './plans';
import { sourceRoot, withMoves } from '../../../hosts/application/writes';

type Operations = Pick<Desktop,'catalog'>;

export function catalogAddress(fs:Pick<import('../../../vfs/filesystem').ProjectVfs,'path'>|undefined){
  return <T extends {path:string}>(row:T)=>({...row,virtualPath:fs?.path(row.path)});
}

interface AgentContext {
  rememberProject(info:ProjectInfo):Promise<unknown>;
  refreshLanguage():void;
  readonly provider:ProjectProvider;
  readonly api:Operations;
  readonly indexed:Awaited<ReturnType<Operations['catalog']>>|undefined;
}

export function agentOperations(context:EditorContext,agent:AgentContext) {
  const {serialized,root,project,companionFiles,invalidate}=context;
  const {provider,api,rememberProject,refreshLanguage}=agent;
  // Only the main process needs the mapping from editor documents to the
  // owning records in the independent ModLattice project.
  function indexed(catalog:Awaited<ReturnType<Operations['catalog']>>) {
    const snapshot=context.owner?.store.snapshot;
    const platforms=snapshot&&!catalog.roots.world&&catalog.roots.bp!==undefined&&catalog.roots.rp!==undefined
      ?platformEntries(snapshot):undefined;
    const locations=context.owner?.locations(),origins=new Map<string,Origin>();
    const unscopedTextures=new Set<string>();
    if(snapshot&&locations)for(const [path,{owner}] of locations){
      const resource=snapshot.assets.get(owner)??snapshot.content.get(owner);
      if(resource?.kind==='texture'&&resource.properties.scope===undefined)unscopedTextures.add(path);
      const origin=resource?.properties.artwork;
      if(isOrigin(origin))origins.set(path,origin);
    }
    return {...catalog,platformRevision:snapshot?.revision,platforms,blockedJavaProfiles:platforms&&targetProfiles(snapshot).blocked,
      locations,origins,unscopedTextures,artSource:context.owner?.source};
  }
  const indexes=new WeakMap<Awaited<ReturnType<Operations['catalog']>>,{revision?:number;value:ReturnType<typeof indexed>}>();
  async function agentIndex(id: string) {
    await project(id);
    const catalog=agent.indexed ?? await api.catalog(id);
    root(id);
    const revision=context.owner?.revision;
    const cached=indexes.get(catalog);
    if (cached && cached.revision===revision) return cached.value;
    const value=indexed(catalog);
    indexes.set(catalog,{revision,value});
    return value;
  }
  // The desktop picker chooses the parent after review. Keep this session
  // active, including unsaved drafts. No imported file enters its tree.
  function agentImport(id:string,parent:string,settings:ProjectSettings,
    source:PackageData,selection:ArchiveSelection,current:()=>void) {
    return serialized(async()=>{
      const active=await project(id);
      const folder=await realpath(parent);
      const relative=path.relative(sourceRoot(active.path),folder);
      if (!path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep))
        throw failure('errors.targetFolder');
      current();
      const imported = await provider.create(folder,settings,source,selection);
      const result=imported.info;
      await imported.close();
      const registered=await rememberProject(result).then(()=>true,()=>false);
      return {registered,verified:result.type===settings.type && result.version===settings.version};
    });
  }
  // Main-process only. Rebuild the approved write set from a fresh catalog
  // inside the same FIFO as manual saves. No renderer IPC accepts a file list.
  function planLanguageSync(id:string,catalog:Awaited<ReturnType<Operations['catalog']>>,pack:LanguagePack,action:LanguageAction) {
    return context.languageHistory.plan(context.requireWorkbench(id),catalog,pack,action);
  }
  function agentCommit(id:string, plan:(catalog:ReturnType<typeof indexed>)=>
      Promise<{changes:Change[]; artwork?:ArtworkUpdate; shared?:string[]; scope?:'common'|'java'; creation?:{file:string;scope:'common'|'java'};guard:()=>Promise<void>}>,preview=false) {
    return serialized(async()=>{
      const info=await project(id);
      const native=await context.references.catalog(info);
      // Rebuild the same VFS projection used by catalog(), inside the save FIFO.
      const address=catalogAddress(context.owner?.vfs);
      const {changes,guard,creation,artwork,shared,scope}=await plan(indexed({...native,
        objects:native.objects.map(address),entries:context.references.entries.map(address),revision:context.epoch}));
      if (!changes.length || changes.length>32 || native.roots.world) throw conflict();
      await guard();
      if(preview){
        if(!artwork||!context.owner)throw conflict();
        context.owner.previewArtwork(changes,artwork,shared,scope);
        return;
      }
      for (const change of changes) {
        const relative=path.relative(info.path,change.file).split(path.sep).join('/');
        if (relative==='lattice/folders.json') {
          if (!change.data || change.hash!==native.treeHash ||
              change.file!==path.join(await metadataFolder(info.path),'folders.json')) throw conflict();
          continue;
        }
        if (await projectFile(info.path,relative,change.hash===null)!==change.file) throw conflict();
        if (!change.data) {
          if (!context.languageHistory.permits(changes,change)) throw conflict();
          continue;
        }
        if (sourceKind(relative,native.roots) && /\.(json|[jt]s|mcfunction|mcstructure)$/i.test(relative))
          context.references.guard(context.references.parse(relative,structurePath(relative)?readStructure(change.data).text:change.data.toString('utf8')));
      }
      const verify=async()=>{
        await context.references.verify(info);
        await project(id);
        await guard();
      };
      if(artwork){
        if(!context.owner)throw conflict();
        await verify();
        await context.owner.submit(changes,undefined,shared,scope,artwork);
      }else if(creation){
        if(!context.owner||!changes.some(c=>c.hash===null&&c.file===path.join(info.path,creation.file)))throw conflict();
        await verify();
        await context.owner.submit(changes,undefined,[creation.file],creation.scope);
      }else await commit(changes,verify);
      context.languageHistory.committed(changes);
      invalidate();
      refreshLanguage();
    });
  }
  function agentDocument(id:string, relative:string, text:string) {
    return serialized(async()=>{
      const info=await project(id);
      await context.references.sync(info,undefined,true,context.watching);
      if (!sourceKind(relative,context.references.roots)) return;
      // Bind the approval to the bytes the compatibility writer will persist.
      // The reviewed source and its content hash stay in virtual form.
      const fs=context.owner?.vfs;
      const address=fs?.path(relative);
      const projected=fs&&address?fs.text(address,text,'write'):text;
      const projectedHash=projected===text?undefined:digest(Buffer.from(projected));
      text=projected;
      const next=context.references.parse(relative,text);
      context.references.guard(next);
      if (/\.json$/i.test(relative)) {
        const plan=await context.bindings.plan(info,context.references,new Set([relative]),next,false,{preview:true});
        if (plan.changes.length) throw conflict();
      }
      return projectedHash;
    });
  }
  async function physicalBaseline(changes:Change[],scope:unknown) {
    const ids=[];
    for (const {file,hash} of changes) if (hash!==null) {
      const st=await lstat(file,{bigint:true});
      if (!st.isFile() || st.nlink!==1n) throw conflict();
      ids.push([st.dev,st.ino,st.birthtimeNs,st.mtimeNs].join('|'));
    }
    return digest(Buffer.from(JSON.stringify([scope,ids])));
  }
  async function verifyChanges(changes:Change[],files:ResourceSave['files']) {
    for (const [i,{file}] of changes.entries()) {
      const bytes=await optional(file).catch(()=>undefined);
      if (bytes===undefined || (bytes ? digest(bytes) : null)!==files[i].nextHash) return false;
    }
    return true;
  }
  // The caller supplies a path mapping, never the replacement bytes or auxiliary files.
  function agentMove(id:string, paths:MovePlan['moves'],guard?:(plan:MovePlan)=>Promise<void>) {
    return serialized(async()=>{
      const info=await project(id);
      const cat=await context.references.catalog(info);
      if (cat.roots.world || !paths.length || paths.length>16) throw conflict();
      const entries=new Map(cat.objects.filter(libraryEntry).map(e=>[e.path,e]));
      const selected:Entry[]=[],moves:Move[]=[];
      for (const row of paths) {
        const entry=entries.get(row.path);
        if (!entry) throw failure('errors.gone');
        const hash=entry.hash ?? context.references.hash(row.path) ?? (await readDisk(await projectFile(info.path,row.path))).hash;
        selected.push(entry);
        moves.push({path:row.path,destination:row.destination,hash});
      }
      const base={tree:cat.treeHash,imports:cat.importsHash,atlas:cat.atlasHash,terrain:cat.terrainHash??null};
      const {changes,finish,review}=await planMove(info,moves,base,context.references,context.bindings,cat,true);
      if (changes.length>64) throw failure('errors.deleteSize');
      const files=companionFiles(info,changes);
      const dynamicCount=context.references.query({paths:moves.map(m=>m.path)},new Set()).dynamic.length;
      const identities=()=>physicalBaseline(changes,[info.metadataHash,base,files]);
      const plan:MovePlan={roots:cat.roots,selected,moves:paths,files,dynamicCount,baseline:await identities(),identifiers:review.identifiers};
      if (!guard) return {plan};
      await guard(plan);
      for (const move of moves) await projectFile(info.path,move.destination,true);
      await withMoves(moves, () => commit(changes,async()=>{
        await context.references.verify(info);
        await project(id);
        if (await identities()!==plan.baseline) throw conflict();
        await guard(plan);
      }));
      finish();
      invalidate();
      refreshLanguage();
      return {plan,verified:await verifyChanges(changes,files)};
    });
  }
  // Main-process only. Accept library keys, never caller-supplied filenames
  // for companions, replacement bytes or folder operations.
  function agentDeletion(id:string, paths:string[],
      guard?:(plan:DeletionPlan)=>Promise<void>) {
    return serialized(async()=>{
      const info=await project(id);
      const cat=await context.references.catalog(info);
      const entries=new Map(cat.objects.filter(libraryEntry).map(e=>[e.path,e]));
      if (cat.roots.world || !paths.length || new Set(paths).size!==paths.length) throw conflict();
      const selected=paths.map(p=>{
        const entry=entries.get(p);
        if (!entry) throw failure('errors.gone');
        return entry;
      });
      const deleteFiles=[];
      for (const entry of selected) {
        const hash=entry.hash ?? context.references.hash(entry.path) ??
          (await readDisk(await projectFile(info.path,entry.path))).hash;
        deleteFiles.push({path:entry.path,hash});
      }
      const expected=deletionBaseline(cat,selected);
      const {changes,finish,dynamicCount,manualMappings}=await planOrganization(info,cat,
        {op:'delete',deleteFiles,expected},context.references,context.bindings,true,context.owner);
      const files=companionFiles(info,changes);
      const identities=()=>physicalBaseline(changes,[info.metadataHash,cat.treeHash,expected,files]);
      const plan:DeletionPlan={roots:cat.roots,selected,files,dynamicCount,manualMappings,baseline:await identities()};
      if (!guard) return {plan};
      await commit(changes,async()=>{
        await context.references.verify(info);
        await project(id);
        if (await identities()!==plan.baseline) throw conflict();
        await guard(plan);
      });
      finish?.();
      invalidate();
      refreshLanguage();
      // Check the editor-owned files as well as the visible pack entries.
      return {plan,verified:await verifyChanges(changes,files)};
    });
  }
  // Only the receipt for a newly installed icon may release its unused
  // mapping. The PNG, existing definitions and other consumers are retained.
  function undoAgentCreation(id:string, relative:string, hash:string, treeHash:string|null,
      createdIcon:{key:string;path:string}|null,
      approval?:{files:ResourceSave['files']; guard:()=>Promise<void>}) {
    return serialized(async ()=>{
      const info=await project(id);
      const cat=await context.references.catalog(info);
      const entry=cat.objects.find(e=>e.path===relative && e.kind==='item');
      if (!entry || entry.hash!==hash || cat.treeError || cat.treeHash!==treeHash || info.metadataError ||
          context.references.query({paths:[relative]},new Set()).dynamic.length) throw failure('errors.conflict');
      const {changes}=await deletionChanges(info.path,cat,{op:'delete',deleteFiles:[{path:relative,hash}],
        expected:deletionBaseline(cat,[entry])},context.references,context.bindings);
      if (changes.length!==1 || changes[0].data!==null || changes[0].file!==await projectFile(info.path,relative))
        throw failure('errors.conflict');
      const plan = createdIcon && entry.icon===createdIcon.key && cat.icons[createdIcon.key]===createdIcon.path
        ? await context.bindings.plan(info,context.references,new Set([relative]),undefined,false,{preview:!approval})
        : undefined;
      const companions=plan?.changes ?? [];
      if (Object.hasOwn(cat.tree.placement,relative)) {
        const tree=structuredClone(cat.tree);
        clearFileSettings(tree,relative);
        companions.push(await folderChange(info,cat,tree,true));
      }
      const files=companionFiles(info,companions);
      if (!approval) return files;
      if (!isDeepStrictEqual(files,approval.files)) throw conflict();
      await commit([...changes,...companions],async()=>{ await context.references.verify(info); await approval.guard(); });
      plan?.done();
      invalidate(files.length ? undefined : relative);
      return files;
    });
  }

  return {agentIndex,agentImport,agentCommit,planLanguageSync,agentDocument,agentDeletion,agentMove,undoAgentCreation};
}
