import type { DiskFile, ProjectBuild, ProjectBuildRequest, ProjectHistory, ProjectHistoryAction,
  ProjectSettings, Resource, SaveResult } from './contracts';
import { ProjectError, type ProjectEvent } from '../kernel';
import type { Request as RuntimeRequest, RuntimeEvent, Snapshot as RuntimeSnapshot } from '../runtime/protocol';
import type { PublicationReport } from './artifacts';
import type { LogicalLocation } from './platform';
import type { ApprovedSave } from './projection';
import { authoringDefaults,isItemTarget,targetReport,type ItemTarget } from './itemTargets';

export interface ConnectionHost {
  uuid():string;
  digestText(text:string):{hash:string;bytes:number};
  approvedSave:ApprovedSave;
  open(options:OpenOptions,report:(event:RuntimeEvent)=>void):Promise<{service:WorkspaceService;id:string;root:string}>;
  publish(file:string,pkg:Awaited<ReturnType<WorkspaceService['prepare']>>):Promise<{name:string;bytes:number;hash:string}>;
}

// The headless boundary needs a subset of the same service. Keeping the
// input types here prevents a protocol client from acquiring workbench-only
// operations or asset paths through the full desktop composition.
interface ReferenceSummary {
  users:readonly {path:string;field:readonly (string|number)[]}[];
  dynamic:{readonly length:number};
  issues:{readonly length:number};
}
interface PublicationCheck extends PublicationReport {
  target:string;
  bytes:number;
  errors:number;
  hash:string;
  extension:string;
}
export interface WorkspaceService {
  readonly runtimeBusy?: boolean;
  readonly api:{
    openProject(root:string):Promise<{id:string}>;
    createProject(folder:string,settings:ProjectSettings):Promise<{id:string}>;
    closeProject(id:string):Promise<void>;
    projectHistory(id:string,action:ProjectHistoryAction):Promise<ProjectHistory>;
    projectBuild(id:string,request:ProjectBuildRequest):Promise<ProjectBuild>;
    listResources(id:string):Promise<readonly Resource[]>;
    readDocument(id:string,path:string):Promise<DiskFile>;
    references(id:string,query:{paths:string[]}):Promise<ReferenceSummary>;
    saveDocument(id:string,path:string,text:string,hash:string,scope:true):Promise<SaveResult>;
    checkPackage(id:string,target:string,review:true):Promise<PublicationCheck>;
    runtime(id:string,request:RuntimeRequest):Promise<RuntimeSnapshot>;
  };
  importDirectory(source:string,destination:string):Promise<{id:string}>;
  importArchive(source:string,destination:string,settings:ProjectSettings,member?:number):Promise<{id:string}>;
  observe(id:string,listener:(event:ProjectEvent)=>void):()=>void;
  locations(id:string):ReadonlyMap<string,LogicalLocation>;
  prepareItems(id:string,version:string,targets:ItemTarget[],mc?:import('./itemTargets').JavaVersion):Promise<{
    files:{name:string;bytes:Uint8Array;target:ItemTarget}[];
    artifacts:{name:string;bytes:number;hash:string;target:ItemTarget;requires:string[]}[];
    issues:import('../i18n').Text[];verify:()=>Promise<void>;
  }>;
  prepare(id:string,target:string,reproducible:true):Promise<{
    extension:string;bytes:Uint8Array;verify?:()=>Promise<void>;
  }>;
  dispose():void;
}

export interface Grants {
  visible(path: string): boolean;
  writes: readonly string[];
  runtime?: boolean;
  output?: string;
}

interface Review {
  token: string;
  path: string;
  revision: number;
  before: string;
  after: string;
  text: string;
  expires: number;
}

type Event = { seq: number } & (
  | { type: ProjectEvent['type']; revision: number; affected: number }
  | { type: 'runtime'; event: RuntimeEvent }
);

export interface OpenOptions {
  root: string;
  data: string;
  grants: Grants;
  create?: ProjectSettings;
  from?: string;
  member?: number;
}

function requireGrant(granted: unknown, code = 'denied'): asserts granted {
  if (!granted) throw new ProjectError(code);
}

// A headless caller receives the same service as the desktop. The binding
// controls authority and lifetimes only. Domain operations remain in the
// workspace, including all validation, projection and transaction planning.
export class ProjectConnection {
  readonly #service: WorkspaceService;
  readonly #session: string;
  readonly #writes: ReadonlySet<string>;
  readonly #grants: Grants;
  readonly #reviews = new Map<string, Review>();
  readonly #events: Event[];
  readonly #unsubscribe: () => void;
  readonly #root: string;

  private constructor(private readonly host:ConnectionHost,service: WorkspaceService, id: string, root: string, grants: Grants,
    events: Event[], next: () => number) {
    this.#service = service;
    this.#session = id;
    this.#root = root;
    this.#writes = new Set(grants.writes);
    this.#grants = { ...grants };
    this.#events = events;
    this.#unsubscribe = service.observe(id, event => {
      this.#reviews.clear();
      events.push({ seq: next(), type: event.type, revision: event.revision, affected: event.affected.length });
      if (events.length > 128) events.shift();
    });
  }

  static async open(options:OpenOptions,host:ConnectionHost) {
    if(options.grants.writes.some(path=>!options.grants.visible(path)))throw new ProjectError('denied');
    const events:Event[]=[];
    let sequence=0;
    const next=()=>++sequence;
    const {service,id,root}=await host.open(options,event=>{
      events.push({seq:next(),type:'runtime',event:structuredClone(event)});
      if(events.length>128)events.shift();
    });
    try {
      return new ProjectConnection(host,service,id,root,options.grants,events,next);
    } catch(error) {
      service.dispose();
      throw error;
    }
  }

  get writable() { return this.#writes.size > 0; }
  get runtimeEnabled() { return !!this.#grants.runtime; }
  get exportEnabled() { return !!this.#grants.output; }

  async status() {
    const { canUndo, canRedo, revision, project } = await this.#service.api.projectHistory(this.#session, 'status');
    const { active, profiles, runtime } = await this.#service.api.projectBuild(this.#session, { type: 'list' });
    return { name: project.name, namespace: project.namespace, version: project.version,
      ...(project.defaultScope?authoringDefaults(project.defaultScope):{}),
      revision, active, profiles, canUndo, canRedo, ...(this.runtimeEnabled && runtime ? {runtime} : {}) };
  }

  async list(offset: number) {
    const locations = this.#service.locations(this.#session);
    const ids = new Set((await this.#service.api.listResources(this.#session)).map(file=>file.fileId));
    const all = [...locations].filter(([path,file])=>ids.has(file.id) && this.#grants.visible(path));
    const items = all.slice(offset,offset+80).map(([path,file])=>({
      path,owner:file.owner,writable:this.#writes.has(path),
    }));
    return { total: all.length, items, next: offset + items.length < all.length ? offset + items.length : null };
  }

  #resource(path: string) {
    requireGrant(this.#grants.visible(path) && this.#service.locations(this.#session).has(path));
  }

  async read(path: string) {
    this.#resource(path);
    const disk = await this.#service.api.readDocument(this.#session, path);
    requireGrant(disk.kind === 'text', 'text-required');
    return { path, text: disk.content, bytes: disk.bytes, hash: disk.hash };
  }

  async references(path: string) {
    this.#resource(path);
    const report = await this.#service.api.references(this.#session, { paths: [path] });
    const users = report.users.filter(row => this.#grants.visible(row.path));
    return { path, users: users.slice(0, 100).map(row => ({ path: row.path, field: row.field })),
      total: users.length, unresolved: report.dynamic.length, issues: report.issues.length };
  }

  async review(path: string, before: string, text: string) {
    requireGrant(this.#writes.has(path));
    const status = await this.status();
    const file = await this.read(path);
    requireGrant(file.hash === before, 'stale-document');
    const {hash:after,bytes}=this.host.digestText(text);
    const token=this.host.uuid();
    const ticket = { token, path, revision: status.revision, before, after, expires: Date.now() + 120000 };
    const preview = await this.host.approvedSave({ root:this.#root, ...ticket, preview:true },
      () => this.#service.api.saveDocument(this.#session, path, text, before, true));
    requireGrant(preview.status === 'saved' && preview.hash === ticket.after, 'conflict');
    if (this.#reviews.size >= 16) {
      const first = this.#reviews.keys().next();
      if (!first.done) this.#reviews.delete(first.value);
    }
    this.#reviews.set(token, { ...ticket, text });
    return { ...ticket, bytes };
  }

  async commit(token: string, signal?: AbortSignal) {
    const ticket = this.#reviews.get(token);
    this.#reviews.delete(token);
    requireGrant(ticket && this.#writes.has(ticket.path) && Date.now() <= ticket.expires, 'invalid-review');
    const { path, revision, before, after, text } = ticket;
    requireGrant((await this.status()).revision === revision, 'stale-review');
    signal?.throwIfAborted();
    const saved = await this.host.approvedSave({ root: this.#root, path, before, after, revision, expires:ticket.expires, signal },
      () => this.#service.api.saveDocument(this.#session, path, text, before, true));
    requireGrant(saved.status === 'saved' && saved.hash === after && (await this.read(path)).hash === after, 'conflict');
    return { path, hash: after, revision: (await this.status()).revision };
  }

  async history(action: 'undo' | 'redo' | 'refresh') {
    requireGrant(action === 'refresh' || this.writable);
    this.#reviews.clear();
    await this.#service.api.projectHistory(this.#session, action);
    return this.status();
  }

  events(after: number) {
    const rows = this.#events.filter(row => row.seq > after).slice(0, 20);
    return { items: rows, cursor: rows.at(-1)?.seq ?? after,
      truncated: !!this.#events.length && after < this.#events[0].seq - 1 };
  }

  async select(profile: string) {
    this.#reviews.clear();
    return this.#service.api.projectBuild(this.#session, { type: 'select', profile });
  }

  async build(profile?: string, fresh = false) {
    return this.#service.api.projectBuild(this.#session, { type: fresh ? 'rebuild' : 'build', profile });
  }

  async validate(target?:string) {
    const {version,defaultTargets}=await this.status();
    const names=target?[target]:defaultTargets;
    if(!names||!target&&names.length===1)return this.#service.api.checkPackage(this.#session,version,true);
    requireGrant(names.every(isItemTarget));
    const {artifacts,issues}=await this.#service.prepareItems(this.#session,version,names);
    return {...targetReport(names,defaultTargets??names,artifacts),files:artifacts,errors:issues.length,issues,verified:!issues.length&&artifacts.length===names.length};
  }

  async export(target?:string) {
    const file=this.#grants.output;
    requireGrant(file);
    const {version,defaultScope}=await this.status();
    if(!target){
      requireGrant(defaultScope!=='java','target-required');
      return this.host.publish(file,await this.#service.prepare(this.#session,version,true));
    }
    requireGrant(isItemTarget(target));
    const {files,artifacts,verify}=await this.#service.prepareItems(this.#session,version,[target]);
    requireGrant(files.length===1,'build-failed');
    const result=await this.host.publish(file,{bytes:files[0].bytes,extension:target==='bedrock'?'mcaddon':'jar',verify});
    return {...artifacts[0],...result};
  }

  async selectRuntime(profile?:string) {
    requireGrant(this.runtimeEnabled);
    requireGrant(!this.#service.runtimeBusy, 'busy');
    const { revision, runtime } = await this.#service.api.projectBuild(this.#session, {type:'list'});
    requireGrant(runtime, 'unsupported-platform');
    return this.#service.api.projectBuild(this.#session, {type:'runtimeProfile', profile, revision, generation:runtime.generation});
  }

  runtime(request: RuntimeRequest) {
    requireGrant(this.runtimeEnabled);
    return this.#service.api.runtime(this.#session, request);
  }

  async close() {
    this.#unsubscribe();
    this.#reviews.clear();
    try { await this.#service.api.closeProject(this.#session); }
    finally { this.#service.dispose(); }
  }
}
