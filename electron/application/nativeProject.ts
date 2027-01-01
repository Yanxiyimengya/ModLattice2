import type {
  ArtworkUpdate, ProjectBuild, ProjectBuildRequest, ProjectHistory, ProjectHistoryAction, ProjectInfo, ProjectSettings,
} from './contracts';
import type { ArchiveSelection, PackageSource, OutputRequest } from './artifacts';
import type { Input } from '../runtime/protocol';
import { LocatedError } from '../diagnostics/issue';
import { diagnostic, failure, msg } from '../i18n';
import type { ProjectEdit, ProjectSnapshot, ProjectStore } from '../kernel';
import type { Change, Projection, Relocation } from './projection';
import type { Lease, PlatformWorkspace, ProjectPlatform, WorkspaceHost } from './platform';

export async function inspectProject(root:string,host:WorkspaceHost):Promise<ProjectInfo> {
  try {
    // A raw input directory is importable, but is not a saved project.
    if (!await host.native(root)) throw failure('recent.invalid');
    const store=await host.open(root);
    const profile=store.snapshot.manifest.defaultProfile;
    const driver=host.platforms.forProfile(store.snapshot,profile);
    const info=driver.attach(store,host.cache).project(root,profile);
    driver.check(info);
    return info;
  } catch (error) {
    return { path:root,name:host.label(root)||root,kind:'island',type:'',version:'',
      metadataHash:null,metadataError:diagnostic(error) };
  }
}

export class NativeProject implements Projection {
  readonly #workspace: PlatformWorkspace;
  readonly #unregister: () => void;
  #hashes: ReadonlyMap<string, string>;
  #blocked = false;
  #writing = false;
  #runChoice?: string;
  #generation = 0;
  #changed: string[] = [];
  readonly root: string;

  private constructor(
    readonly source: string, readonly store: ProjectStore, readonly profile: string,
    private readonly host:WorkspaceHost, private readonly lease:Lease, view:PlatformWorkspace,
    readonly platform:ProjectPlatform,
    readonly convertedFrom?: string,
  ) {
    this.#workspace = view;
    this.root = lease.root;
    this.#hashes = view.logicalHashes(store.snapshot, profile);
    this.#unregister = host.register(this);
  }

  static async #attach(host:WorkspaceHost,root:string,store:ProjectStore,convertedFrom?:string,
    profile=store.snapshot.manifest.defaultProfile) {
    const driver=host.platforms.forProfile(store.snapshot,profile);
    const view=driver.attach(store,host.cache);
    const lease=await host.scratch();
    try {
      const info=await view.mount(lease.root,profile);
      driver.check(info);
      return new NativeProject(root,store,profile,host,lease,view,driver,convertedFrom);
    } catch(error) {
      await host.release(lease,view.logicalHashes(store.snapshot,profile),driver.emptyDirectories,view.ownership?.(lease.root)).catch(()=>{});
      throw error;
    }
  }

  static async open(host:WorkspaceHost,root:string,fallback?:string) {
    if(await host.native(root))return NativeProject.#attach(host,root,await host.open(root));
    if(!fallback||host.inside(root,host.cache))throw failure('errors.chooseProject');
    return NativeProject.importDirectory(host,root,{fallback});
  }

  static async importDirectory(host:WorkspaceHost,root:string,target:{fallback:string}|{destination:string}) {
    if(await host.native(root)||host.inside(root,host.cache))throw failure('errors.chooseProject');
    const driver=host.platforms.require();
    if(!driver.importDirectory)throw failure('errors.targetUnsupported');
    const info=await driver.inspect(root);
    if(info.metadataError)throw failure('errors.projectRead');
    driver.check(info);
    let copy:string;
    if('destination' in target){
      copy=target.destination;
      if(host.inside(root,copy)||host.inside(copy,root))throw failure('errors.targetFolder');
      await host.reserve(copy);
    }else copy=await host.reserveCopy(root,target.fallback);
    try {
      const store=await driver.importDirectory(copy,info);
      return await NativeProject.#attach(host,copy,store,root);
    }catch(error){
      await host.discardEmpty(copy);
      throw error;
    }
  }

  static async create(host:WorkspaceHost,folder:string,settings:ProjectSettings,
    archive?:PackageSource,selection?:ArchiveSelection) {
    const driver=host.platforms.require(settings.platform);
    if(!driver.createTemplate||!driver.importDirectory)throw failure('errors.targetUnsupported');
    const source=await host.destination(folder,settings.name);
    const temp=await host.scratch();
    let staged:Lease|undefined;
    let reserved=false;
    try {
      const info=await driver.createTemplate(temp.root,settings,archive,selection);
      staged=await host.child(info.path,temp.root);
      await host.reserve(source);
      reserved=true;
      const store=await driver.importDirectory(source,info);
      const hashes=driver.attach(store,host.cache).logicalHashes();
      await host.release(staged,hashes,driver.emptyDirectories).catch(()=>{});
      return await NativeProject.#attach(host,source,store);
    }catch(error){
      if(reserved)await host.discardEmpty(source);
      if(!staged)await host.discardEmpty(temp.root);
      throw error;
    }
  }

  get projectId() { return this.store.snapshot.manifest.id; }
  get info() { return this.#workspace.project(this.source, this.profile); }
  get view() { return this.#workspace.project(this.root, this.profile); }
  get revision() { return this.store.snapshot.revision; }
  get writing() { return this.#writing; }
  get changed() { return this.#changed.slice(); }
  hash(path: string) { return this.#hashes.get(path); }
  locations() { return this.#workspace.locations(); }
  output(request:OutputRequest) {
    return request === 'auto' ? this.#workspace.output?.(this.profile)??'auto' : request;
  }

  async package(target:string,reproducible:boolean,review:boolean,request:OutputRequest) {
    if(this.#blocked)throw failure('errors.conflict');
    const options={target,reproducible,review,request:structuredClone(request)};
    if(this.#workspace.packageMounted){
      await this.host.verify(this.lease);
      return this.#workspace.packageMounted(this.root,this.profile,options);
    }
    if(!this.#workspace.package)throw failure('errors.targetUnsupported');
    await this.#verifyMount();
    return this.#workspace.package(this.profile,options);
  }

  // The game installation, the editing/build profile and the run profile have
  // independent lifetimes. Only an explicit run choice overrides Auto.
  #runtimeProfile(base: ProjectSnapshot) {
    if (this.#runChoice !== undefined) return this.#runChoice;
    const debug = base.profiles.get('debug');
    const fallback = base.profiles.get(base.manifest.defaultProfile);
    const available = (profile: typeof debug) => profile?.platform === this.platform.id && this.platform.accepts(profile);
    return debug?.mode === 'debug' && available(debug) ? debug.id
      : fallback && available(fallback) ? fallback.id : this.profile;
  }
  get runtime() {
    return { profile: this.#runtimeProfile(this.store.snapshot),
      automatic: this.#runChoice === undefined, generation: this.#generation };
  }
  get runtimeView() {
    return this.#workspace.project(this.root, this.runtime.profile);
  }

  async #chooseRuntime({profile, revision, generation}: Extract<ProjectBuildRequest, {type:'runtimeProfile'}>) {
    if (!this.#workspace.stageOutput) throw failure('errors.targetUnsupported');
    const base = this.store.snapshot;
    const current = () => this.store.snapshot === base && generation === this.#generation && revision === base.revision;
    if (!current()) throw failure('project.runtimeStale');
    if (profile !== undefined) {
      const selected = base.profiles.get(profile);
      if (!selected) throw failure('errors.targetUnsupported');
      if (this.platform.id !== selected.platform || !this.host.platforms.supports(selected)) {
        const path = 'profiles/' + selected.id + '.json';
        throw new LocatedError(msg('errors.file', {path, reason:msg('errors.targetUnsupported')}), {code:'project.runtimeProfile', path});
      }
    }
    await this.verify(base);
    if (!current()) throw failure('project.runtimeStale');
    if (profile !== this.#runChoice) {
      this.#runChoice = profile;
      this.#generation++;
    }
  }

  async stage<T>(purpose: 'runtime' | 'publish', consume: (info: ProjectInfo, inputs: Input[]) => Promise<T>, inputs: Input[] = []): Promise<T> {
    const base = this.store.snapshot;
    const { profile, generation } = this.runtime;
    const pins = inputs.map(({ path, hash }) => ({ path, hash }));
    await this.#verifyMount(base);
    // A renderer pins the bytes in its editing view. Those fingerprints must
    // match before applying any platform-verified output transformations.
    for (const {path,hash} of pins) {
      if (this.#hashes.get(path) !== hash) throw failure('errors.file', {path,reason:msg('documents.changed')});
    }
    if(!this.#workspace.stageOutput)throw failure('errors.targetUnsupported');
    const id = purpose === 'runtime' ? profile : this.profile;
    const output = await this.#workspace.stageOutput(id, false, (info, variants) => {
      if (this.store.snapshot !== base || this.#generation !== generation) throw failure('project.runtimeStale');
      return consume(info, pins.map(({path,hash}) => ({path,hash:variants.get(path) ?? hash})));
    });
    return output.value;
  }

  async #verifyMount(base = this.store.snapshot) {
    if(this.#blocked)throw failure('errors.conflict');
    await this.host.verify(this.lease);
    await this.#workspace.verifyMount(this.root,base,this.profile);
  }

  async verify(base = this.store.snapshot) {
    if(this.#blocked)throw failure('errors.conflict');
    await this.host.verify(this.lease);
    await this.#workspace.verify(this.root, base, this.profile);
  }

  async #sync(previous: ProjectSnapshot) {
    if (previous === this.store.snapshot) return;
    try {
      if(this.host.platforms.forProfile(this.store.snapshot,this.profile)!==this.platform)
        throw failure('errors.targetUnsupported');
      await this.host.updateProjection(this, () => this.#workspace.update(this.root, previous, this.profile));
      const hashes = this.#workspace.logicalHashes(this.store.snapshot, this.profile);
      this.#changed = [...new Set([...this.#hashes.keys(), ...hashes.keys()])].filter(path =>
        hashes.get(path) !== this.#hashes.get(path));
      this.#hashes = hashes;
      // Saving drafts may advance the project revision without changing the
      // requested run. Retire the pin only when its effective profile changes.
      if (this.#workspace.stageOutput) {
        const next = this.store.snapshot;
        const profile = this.#runtimeProfile(previous);
        const path = 'profiles/' + profile + '.json';
        if (profile !== this.#runtimeProfile(next) || previous.hashes.get(path) !== next.hashes.get(path))
          this.#generation++;
      }
    } catch (error) {
      this.#blocked = true;
      throw error;
    }
  }

  previewArtwork(changes:readonly Change[],artwork:ArtworkUpdate,
    common?:readonly string[],creationScope?:'common'|'java'){
    const edits=changes.map(({file,hash,data})=>({path:this.host.logical(this.root,file),hash,data}));
    this.#workspace.preview(edits,this.store.snapshot,{profileId:this.profile,common,creationScope,artwork});
  }

  async submit(changes: readonly Change[], moves?: readonly Relocation[], common?:readonly string[],creationScope?:'common'|'java',
    artwork?:ArtworkUpdate) {
    const base = this.store.snapshot;
    const edits = changes.map(({ file, hash, data }) => {
      const path=this.host.logical(this.root,file);
      if ((this.#hashes.get(path) ?? null) !== hash) throw failure('errors.conflict');
      return { path, hash, data: data && new Uint8Array(data) };
    });
    this.#writing = true;
    try {
      // The mount is an untrusted view. The source itself is independently
      // verified by the storage transaction before and after applying writes.
      await this.#verifyMount(base);
      const options={ profileId: this.profile, moves, common, creationScope, artwork };
      if (this.host.checkPermit(this.source, base.revision, edits)) {
        this.#workspace.preview(edits,base,options);
        return this.store.verify(base);
      }
      await this.#workspace.commit('workspace.save', edits, base, options);
      await this.#sync(base);
    } finally { this.#writing = false; }
  }

  async applyPlatforms(edits:ProjectEdit[],base:ProjectSnapshot) {
    if(this.#blocked)throw failure('errors.conflict');
    this.#writing=true;
    try {
      await this.#verifyMount(base);
      await this.store.commit('workspace.platforms',edits,base);
      await this.#sync(base);
    } finally { this.#writing=false; }
  }

  async history(action: ProjectHistoryAction): Promise<ProjectHistory> {
    const previous = this.store.snapshot;
    if (this.#blocked) throw failure('errors.conflict');
    if (action === 'refresh') await this.store.refresh();
    else if (action === 'undo' || action === 'redo') {
      await this.#verifyMount(previous);
      if (action === 'undo') await this.store.undo();
      else await this.store.redo();
    } else if (action !== 'status') throw failure('errors.relative');
    await this.#sync(previous);
    return { canUndo: this.store.canUndo, canRedo: this.store.canRedo,
      revision: this.revision, project: this.info };
  }

  async select(profile: string) {
    await this.#verifyMount();
    const next = await NativeProject.#attach(this.host, this.source, this.store, undefined, profile);
    next.#generation = this.#generation + 1;
    if (this.platform === next.platform) next.#runChoice = this.#runChoice;
    return next;
  }

  async build(request: ProjectBuildRequest): Promise<ProjectBuild> {
    if (request.type === 'runtimeProfile') await this.#chooseRuntime(request);
    const result: ProjectBuild = {
      active: this.profile, revision: this.revision,
      ...(this.#workspace.stageOutput ? { runtime:this.runtime } : {}),
      profiles: [...this.store.snapshot.profiles.values()].map(p=>
        ({id:p.id,version:p.version,platform:p.platform,mode:p.mode,supported:this.host.platforms.supports(p)})),
    };
    if (request.type === 'list' || request.type === 'runtimeProfile') return result;
    if (request.type === 'clear') {
      result.cleared = await this.#workspace.clear();
      return result;
    }
    if (request.type !== 'build' && request.type !== 'rebuild') throw failure('errors.relative');
    const profile = request.profile ?? this.profile;
    const driver=this.host.platforms.forProfile(this.store.snapshot,profile);
    const workspace=driver===this.platform?this.#workspace:driver.attach(this.store,this.host.cache);
    await this.#verifyMount();
    result.stats = (await workspace.build(profile, { fresh: request.type === 'rebuild' })).stats;
    return result;
  }

  async close() {
    this.#blocked = true;
    this.#unregister();
    await this.host.release(this.lease, this.#hashes,this.platform.emptyDirectories,this.#workspace.ownership?.(this.root)).catch(() => {});
  }
}
