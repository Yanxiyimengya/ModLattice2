import type { ArchiveSelection, PackageData, OutputRequest } from './application/artifacts';
import type { Desktop, ProjectChange, ProjectInfo, ProjectSession, ProjectSettings } from './api';
import {runtimeTrace} from './agent/runtimeTrace';
import type { RuntimeEvent } from './runtime/protocol';
import type { Publication } from './language/protocol';
import { realpath, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { sessionRead } from './application/sessionRead';
import { diagnostic, failure, msg, type Text } from './i18n';
import { gameVersion, isJavaVersion, loaders, requirements, type ItemTarget, type JavaVersion } from './application/itemTargets';
import { bindFiles } from './vfs/workbench';
import { digest } from './files';
import { previewStore } from './cache';
import { inProject } from './hosts/application/writes';
import { NativeProject, inspectProject } from './application/nativeProject';
import { nodeWorkspaceHost } from './hosts/application/nodeWorkspace';
import { prepareProjectZip } from './hosts/application/projectImport';
import type { PlatformRegistry } from './application/platform';
import { recentProjects } from './hosts/application/recent';
import { projectMonitor } from './hosts/application/monitor';
import { platforms, createWorkbench, itemPublisher, javaRuntime } from './composition';

type Operations = Pick<Desktop, 'runtime' | 'language' | 'recentProjects' | 'changeRecent' | 'removeRecent' | 'openProject' | 'createProject' |
  'projectHistory' | 'projectBuild' |
  'editProject' | 'closeProject' | 'listResources' | 'readDocument' | 'readPixels' | 'savePixels' | 'scriptImports' | 'saveScripts' | 'saveDocument' | 'catalog' | 'lootResources' | 'stockItemPreview' | 'createContent' | 'changePlatforms' | 'importOriginal' | 'copySubpack' | 'checkPackage' |
  'languageSync' | 'saveLanguages' | 'projectLocalization' | 'saveProjectLocalization' | 'projectLanguageSync' | 'organize' | 'previewCache' | 'updateAttachment' | 'registerIcon' | 'registerTerrain' | 'importAsset' | 'importAssets' | 'originalAsset' | 'changeAsset' | 'moveAssets' | 'reviewMove' | 'references'>;

export interface ProjectProvider {
  inspect(folder:string): Promise<ProjectInfo>;
  prepareProjectZip(source:string):ReturnType<typeof prepareProjectZip>;
  selectArchive(source:string,settings:ProjectSettings,member?:number):Promise<{type:ProjectSettings['type'];selection:ArchiveSelection}>;
  importDirectory(source:string,destination:string):Promise<NativeProject>;
  open(folder:string): Promise<NativeProject>;
  create(folder:string,settings:ProjectSettings,source?:string|PackageData,selection?:ArchiveSelection): Promise<NativeProject>;
  edit(folder:string,hash:string|null,settings:ProjectSettings,current?:NativeProject): Promise<ProjectInfo>;
}

// Every production entry point binds the native provider. The application
// cannot select a source implementation from a renderer or project setting.
export function workspaceFor(registry:PlatformRegistry) {
  return function nativeWorkspace(userData: string, destinations: Set<string>, approved: Set<string>,
    notify: (change: ProjectChange) => void, publish?: (event: Publication) => void,
    report?: (event: RuntimeEvent) => void, resetAgent?: () => void,
    openLog?: (file:string)=>Promise<void>, prepareAgent?: () => void) {
    const host=nodeWorkspaceHost(userData,registry);
    return composeWorkspace({
      inspect:folder=>inspectProject(folder,host),
      prepareProjectZip:source=>prepareProjectZip(host,source),
      open:folder=>NativeProject.open(host,folder),
      create:(folder,settings,source,selection)=>NativeProject.create(host,folder,settings,source,selection),
      async selectArchive(source,settings,member) {
        const driver=registry.require(settings.platform);
        if(!driver.selectArchive)throw failure('errors.targetUnsupported');
        return driver.selectArchive(source,member);
      },
      importDirectory:(source,destination)=>NativeProject.importDirectory(host,source,destination),
      async edit(folder,hash,settings,current){
        const owner=current??await NativeProject.open(host,folder);
        try{
          const edit=owner.platform.editSettings;
          if(!edit)throw failure('errors.targetUnsupported');
          await inProject(owner,()=>edit(owner.root,hash,settings));
          return owner.info;
        }finally{if(!current)await owner.close();}
      },
    },userData,destinations,approved,notify,publish,report,resetAgent,openLog,prepareAgent);
  };
}

export const nativeWorkspace=workspaceFor(platforms);
export const workspace=nativeWorkspace;

export function composeWorkspace(provider:ProjectProvider,userData: string, destinations: Set<string>, approved: Set<string>,
  notify: (change: ProjectChange) => void, publish: (event: Publication) => void = () => {},
  report: (event: RuntimeEvent) => void = () => {}, resetAgent: () => void = () => {},
  openLog?: (file:string)=>Promise<void>, prepareAgent?: () => void) {
  let session: ProjectSession | undefined;
  let visible: ProjectSession | undefined;
  let native: NativeProject | undefined;
  let epoch=0;
  let java=itemPublisher();
  function invalidate(relative?:string) {epoch++;editor.invalidate(relative);}
  let cache = previewStore();
  let queue = Promise.resolve();
  // Only explicit catalog, history status and profile list requests capture this signal. In particular,
  // validation inside a write or an export always runs to completion in the FIFO.
  let reads = new AbortController();
  function stopReads() {
    reads.abort(failure('errors.closed'));
    reads = new AbortController();
  }
  function switchProject(operation: () => Promise<ProjectSession>) {
    if (session) stopReads();
    return serialized(operation);
  }
  const {api:recents,loaded,rememberProject,isRecent}=recentProjects(userData,{
    approved,serialized,current:()=>visible?.project.path,inspect:folder=>provider.inspect(folder),
  });
  const watching:ReturnType<typeof projectMonitor>=projectMonitor({
    session:()=>session?.id,owner:()=>native,language:()=>editor.language,revision:()=>epoch,
    queued:()=>queue,serialized,notify,changed,invalidate,
  });
  function serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(() => inProject(native, operation));
    queue = result.then(() => {}, () => {});
    return result;
  }

  function active(id:string) {
    if (!native || session?.id!==id) throw failure('errors.closed');
    return native;
  }
  const root=(id:string)=>active(id).root;
  const vfs=(id:string)=>active(id).vfs;
  function requireWorkbench(id:string) {
    const owner=active(id);
    if(!owner.platform.workbench)throw failure('errors.targetUnsupported');
    return owner.root;
  }
  async function project(id:string,workbench=true) {
    const owner=active(id);
    const info=await owner.platform.inspect(workbench?requireWorkbench(id):owner.root);
    owner.platform.check(info);
    if(owner!==native||info.metadataHash!==session?.project.metadataHash)throw failure('errors.settingsChanged');
    return owner.view;
  }
  const trace=runtimeTrace();
  function dispose() {
    trace.clear();
    stopReads();
    if (session) resetAgent();
    invalidate();
    editor.reset();
    watching.stop();
    session = visible = undefined;
    void native?.close();
    native = undefined;
    cache.dispose();
    cache = previewStore();
    java = itemPublisher();
  }

  async function activate(owner:NativeProject) {
    const info=owner.view;
    const entry=await rememberProject(owner.info).catch(async error => {
      await owner.close();
      throw error;
    });
    dispose();
    native = owner;
    session = { id: randomUUID(), project: { ...entry, ...info } };
    visible = { id: session.id, project: { ...session.project, path: owner.source } };
    watching.start(session.id,owner);
    prepareAgent?.();
    return visible;
  }

  function changed(owner: NativeProject, paths: string[]) {
    if (native !== owner || !session || !visible) throw failure('errors.closed');
    Object.assign(session.project, owner.view);
    Object.assign(visible.project, owner.info);
    invalidate();
    resetAgent();
    prepareAgent?.();
    void editor.language?.send({ type: 'refresh' }).catch(() => {});
    notify({ session: session.id, paths, refresh: true, revision: epoch,
      removed:paths.filter(key=>!owner.hash(key)) });
  }

  const scope={
    runtimeAdapters:[javaRuntime(userData,()=>native,(snapshot,loader,mc)=>{
      if(!native?.platform.shared)throw failure('errors.targetUnsupported');
      return java(snapshot,loader,mc,native.platform.shared.read);
    })],
    provider,userData,publish,report:(event:RuntimeEvent)=>{
      if(session?.id===event.session)trace.push(event);
      report(event);
    },openLog,rememberProject,serialized,root,requireWorkbench,project,invalidate,watching,
    get native(){return native;},
    get session(){return session;},
    get epoch(){return epoch;},
    get queue(){return queue;},
    get signal(){return reads.signal;},
  };
  const editor=createWorkbench(scope);
  const api:Operations={
    changePlatforms:(id,request)=>serialized(async()=>{
      await project(id);
      const owner=native;
      if(!owner?.platform.shared)throw failure('errors.targetUnsupported');
      const base=owner.store.snapshot;
      await owner.verify(base);
      const {edits,affected}=owner.platform.shared.edit(base,request);
      owner.store.preview(edits,base);
      if(!request.preview){
        await owner.applyPlatforms(edits,base);
        changed(owner,affected);
      }
      return affected;
    }),
    ...editor.api,
    ...bindFiles(editor.api,vfs),
    ...recents,
    createProject: (folder, settings, archive, selection) => switchProject(async () => {
      await loaded;
      if (!destinations.has(folder)) throw failure('errors.targetFolder');
      return activate(await provider.create(folder,settings,archive,selection));
    }),
    openProject: folder => switchProject(async () => {
      await loaded;
      if (!approved.has(folder)) throw failure('errors.chooseProject');
      const recent = isRecent(folder);
      let attachment: NativeProject;
      try {
        const resolved = await realpath(folder);
        if (!(await stat(resolved)).isDirectory() || path.relative(folder, resolved) !== '') {
          throw failure('errors.realFolder');
        }
        attachment = await provider.open(resolved);
      } catch (error) {
        // Only flag a stale entry if inspection fails too. Mount errors can be temporary.
        if (recent && (await provider.inspect(folder)).metadataError) throw failure('recent.invalid');
        throw error;
      }
      return activate(attachment);
    }),
    editProject: (folder, hash, settings) => serialized(async () => {
      if (!approved.has(folder)) throw failure('errors.chooseProject');
      const owner = native?.source === folder ? native : undefined;
      const info = await provider.edit(folder,hash,settings,owner);
      if (owner) changed(owner,owner.changed);
      return info;
    }),
    projectHistory: (id, action) => {
      if (action === 'status') return sessionRead(scope, id, async () => {
        return active(id).history('status');
      }, 'projectHistory');
      return serialized(async () => {
        const owner = active(id);
        const before = owner.revision;
        const result = await owner.history(action);
        if (owner.revision !== before) changed(owner, owner.changed);
        return result;
      });
    },
    projectBuild: (id, request) => {
      if (request?.type === 'list') return sessionRead(scope, id, async () => {
        return active(id).build({ type: 'list' });
      }, 'projectBuild');
      const changing = request?.type === 'select' || request?.type === 'runtimeProfile';
      if (changing && editor.runtimeBusy) return Promise.reject(failure('runtime.active'));
      return serialized(async () => {
        if (changing && editor.runtimeBusy) throw failure('runtime.active');
        const owner = active(id);
        if (!request || typeof request !== 'object') throw failure('errors.targetUnsupported');
        if (request.type !== 'select') return owner.build(request);
        if (typeof request.profile !== 'string') throw failure('errors.relative');
        if (request.profile !== owner.profile) {
          const selected = await owner.select(request.profile);
          if (native !== owner || session?.id !== id) {
            await selected.close();
            throw failure('errors.closed');
          }
          stopReads();
          editor.reset();
          watching.stop();
          native = selected;
          changed(selected, []);
          publish({ session:id, type:'restart' });
          watching.start(id,selected);
          await owner.close();
        }
        if (!native || session?.id !== id) throw failure('errors.closed');
        return native.build({ type: 'list' });
      });
    },
    async closeProject(id) {
      if (session?.id === id) stopReads();
      // Bound only the wait for our turn. A timed-out request must never
      // dispose a project later, after the user has resumed editing.
      let expired = false;
      let timer: NodeJS.Timeout | undefined;
      const release = serialized(async () => {
        if (!expired && id === session?.id) dispose();
      });
      try {
        await Promise.race([release, new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            expired = true;
            reject(failure('close.queue'));
          }, 8000);
        })]);
      } finally { clearTimeout(timer); }
    },
    previewCache: async (id, key, payload) => {
      root(id);
      return cache(userData,key,payload);
    },
    async listResources(id) { return vfs(id).list(); },
    async checkPackage(session, target, review=false, output='auto') {
      try {
        const {extension,bytes,report}=await prepare(session,target,true,review===true,output);
        return {target,extension,bytes:bytes.length,hash:digest(Buffer.from(bytes)),errors:0,...report};
      } catch (error) {
        const report=review ? native?.platform.blockedReport?.(error) : undefined;
        if(report)return {target,extension:'',bytes:0,hash:'',...report};
        throw error;
      }
    },
  };
  const prepare = (id: string, target: string, reproducible=false, review=false, request:OutputRequest='auto') => serialized(async () => {
    const info = await project(id,false);
    const owner = active(id), base = owner.store.snapshot;
    const verify = () => serialized(async()=>{
      if (active(id)!==owner) throw failure('errors.closed');
      await owner.verify(base);
    });
    request = owner.output(request);
    const name=owner.platform.outputName?.(info.name,request)??info.name;
    const result=await owner.package(target,reproducible,review,request);
    return { ...result, name, root:owner.source, verify };
  });
  const prepareItems=(id:string,version:string,targets:ItemTarget[],mc:JavaVersion=gameVersion)=>serialized(async()=>{
    if(!isJavaVersion(mc))throw failure('errors.targetUnsupported');
    await project(id);
    const owner=native;
    if(!owner?.platform.shared)throw failure('errors.targetUnsupported');
    if(!targets.length || new Set(targets).size!==targets.length ||
        targets.some(key=>key!=='bedrock'&&!loaders.includes(key)))throw failure('errors.relative');
    const base=owner.store.snapshot;
    const verify=async()=>{
      root(id);
      if(owner!==native || owner.store.snapshot!==base)throw failure('native.outputChanged');
      await owner.verify(base);
    };
    await verify();
    const files:{name:string;target:ItemTarget;bytes:Uint8Array}[]=[],issues:Text[]=[];
    for(const target of targets) {
      try{
        if(target==='bedrock'){
          const pkg=await owner.package(version,true,false,'addon');
          files.push({target,name:'bedrock-'+version+'.mcaddon',bytes:pkg.bytes});
        }else{
          const {name,bytes}=await java(base,target,mc,owner.platform.shared.read);
          files.push({target,name,bytes});
        }
      }catch(error){issues.push(msg('errors.file',{path:target,reason:diagnostic(error)}));}
    }
    await verify();
    const artifacts=files.map(({name,bytes,target})=>({name,target,bytes:bytes.byteLength,hash:digest(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)),
      requires:requirements(target,version,mc)}));
    return {files,artifacts,issues,verify:()=>serialized(verify)};
  });
  const {agent,itemResources,referenceStats,approveRuntimeFolder,stopRuntime}=editor;
  return { api, prepare, prepareItems, inspectRuntime(id:string,args:Parameters<typeof trace.read>[0]){root(id);return trace.read(args);},checkPackage:api.checkPackage, dispose, ...agent, itemResources, referenceStats, current: () => visible, active: () => !!session,
    get runtimeBusy() { return editor.runtimeBusy; },
    view: () => session,
    async prepareProjectZip(source:string) {
      const plan = await provider.prepareProjectZip(source);
      return {
        preview: plan.preview,
        importProject: (folder:string, name:string) => serialized(async () => {
          await loaded;
          if (!destinations.has(folder)) throw failure('errors.targetFolder');
          const info = await plan.extract(folder, name);
          const entry = await rememberProject(info).catch(() => { throw failure('recent.saveFailed'); });
          return { ...info, ...entry };
        }),
      };
    },
    importArchive(from:string,destination:string,settings:ProjectSettings,member?:number) {
      return switchProject(async()=>{
        await loaded;
        const folder=path.dirname(destination);
        if(!approved.has(destination)||!destinations.has(folder)||path.basename(destination)!==settings.name)
          throw failure('errors.targetFolder');
        const {type,selection}=await provider.selectArchive(from,settings,member);
        return activate(await provider.create(folder,{...settings,type},from,selection));
      });
    },
    importDirectory(from:string,destination:string) {
      return switchProject(async()=>{
        await loaded;
        if(!approved.has(destination)||!destinations.has(path.dirname(destination)))
          throw failure('errors.targetFolder');
        return activate(await provider.importDirectory(from,destination));
      });
    },
    observe(id: string, listener: (event: import('./kernel').ProjectEvent) => void) {
      return active(id).store.subscribe(event => { if (session?.id === id) listener(event); });
    },
    vfs,
    locations(id: string) {
      return active(id).locations();
    },
    runView<T>(id: string, action: () => Promise<T>) {
      return serialized(async () => { requireWorkbench(id); await native?.verify(); return action(); });
    },
    approveRuntimeFolder,stopRuntime };
}
