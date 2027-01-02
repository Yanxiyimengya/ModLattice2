import { lstat } from 'node:fs/promises';
import { CreationPolicy } from './platform';
import { setTimeout as delay } from 'node:timers/promises';
import type { EditorFiles, ProjectSession } from '../ports';
import type { AssetInput, Entry } from '../../bedrock';
import type { ResourceSave } from '../../references/textures';
import type {LibraryCatalog} from './library';
import { projectFile } from '../../../../files';
import { editable, logical } from './domains';
import { publicName } from '../../../../agent/content';
import { diagnosticWaitMs } from '../../../../agent/protocol';
import { bytes, canonical, check, digest, object, type Dict } from '../../../../agent/node/data';
import {strictJson} from '../../bedrock';
import {packIdentity} from '../../native/manifest';
import {manifestRole,packChange} from '../../native/packEdits';
import {subpackChange} from '../../native/subpackEdits';
import { structurePath } from '../../native/structureView';
import { renderingChange } from '../../native/renderManifest';
import type { Identity, Invocation, ReadTool } from '../../../../agent/core/protocol';
import { shape } from '../../../../agent/core/schema';
import type { BedrockId } from '../contract';
import type { Commit, LiveDocument } from '../../../../agent/protocol';
import { resourceKind, type CommitGuard, type DraftChange, type DraftPort } from './port';

type Source = Pick<EditorFiles, 'readDocument' | 'catalog'> & Partial<Pick<EditorFiles,'saveDocument'|'importAsset'>>;
type Catalog = Awaited<ReturnType<Source['catalog']>>;
export type DocumentRPC = (path?: string, commit?: Commit<BedrockId>) => Promise<LiveDocument | undefined>;

export async function fileIdentity(root:string,path:string) {
  const stat=await lstat(await projectFile(root,path),{bigint:true});
  check(stat.isFile() && stat.nlink===1n,'conflict');
  return digest([stat.dev,stat.ino,stat.birthtimeNs,stat.mtimeNs].join('|'));
}

// Virtual BP/RP IDs have no filesystem authority. Even exact matches resolve
// exclusively through the host index, never through path joining model input.
export function indexResources(catalog: Catalog) {
  const entries = new Map<string, Entry>(),
    seen = new Set<string>();
  for (const entry of catalog.objects) {
    const root = entry.kind === 'item' ? catalog.roots.bp : entry.kind === 'model' ? catalog.roots.rp : undefined;
    if (root === undefined || !entry.path.startsWith(root)) continue;
    const name = (entry.kind === 'item' ? 'BP/' : 'RP/') + entry.path.slice(root.length);
    if (resourceKind(name) !== entry.kind || !entry.path.split('/').every(publicName)) continue;
    check(!seen.has(name.toLowerCase()), 'conflict');
    seen.add(name.toLowerCase());
    entries.set(name, entry);
  }
  return entries;
}
export class ProjectPort implements DraftPort {
  readonly creation:CreationPolicy;
  readonly target: string;
  readonly profile: import('../../compatibility/target').Target;
  readonly entries: Map<string, Entry>;
  readonly active: string;
  readonly handle: string;

  private last?: LiveDocument;
  constructor(
    private api: Source,
    private project: ProjectSession,
    private who: Identity,
    private catalog: Catalog & LibraryCatalog,
    private rpc: DocumentRPC,
    private current: () => void,
    selected?: LiveDocument,
    private readonly peer = false,
    private receipts = new Map<string, Dict>(),
    private validate?: () => Promise<Catalog>,
    private labels?: (query:string) => Promise<Set<string>>,
    readonly projectItems = false,
    goal='',direct=false,
    private readonly currentVfs?:()=>import('../../../../vfs/filesystem').ProjectVfs
  ) {
    this.creation=new CreationPolicy(project.project.defaultScope??'bedrock',goal,!!catalog.platforms,direct);
    this.target = project.project.version;
    this.profile = {version:this.target,platform:project.project.platform,experiments:project.project.experiments};
    this.entries = indexResources(catalog);
    this.active = [...this.entries].find(([, entry]) => entry.path === selected?.path)?.[0] ?? '';
    this.handle = selected?.handle ?? '';
    if (peer) {
      check(resourceKind(this.active) === 'item', 'not_ready');
      for (const key of this.entries.keys()) if (key !== this.active) this.entries.delete(key);
    }
  }
  private guard(actor: Identity) {
    this.current();
    check(
      actor.session === this.who.session && actor.actor === this.who.actor && actor.project === this.who.project,
      'scope_changed'
    );
  }
  list(actor: Identity) {
    this.guard(actor);
    return [...this.entries.keys()];
  }
  resourceId(resource:string) {
    const entry=this.entries.get(resource);
    return entry && this.catalog.locations?.get(entry.path)?.owner;
  }
  async searchLabels(actor: Identity, q: string) {
    this.guard(actor);
    const matches = await this.labels?.(q);
    return this.list(actor).filter((key) => {
      const e = this.entries.get(key)!;
      if (matches) return matches.has(e.path);
      return [e.id, e.label, e.translation, ...e.searchNames??[]].some((x) => x?.toLowerCase().includes(q));
    });
  }
  private async disk(path: string) {
    const file = await projectFile(this.project.project.path, path);
    const stat = await lstat(file);
    check(stat.isFile() && stat.nlink === 1, 'denied');
    check(stat.size <= 524288, 'too_large');
    const result = await this.api.readDocument(this.project.id, path);
    this.current();
    check(result.kind === 'text' && result.bytes <= 524288, 'invalid_resource');
    return result;
  }
  async read(actor: Identity, resource: string) {
    this.guard(actor);
    // Models can be imported during this run. Never widen a linked item grant.
    const entry = !this.peer && this.validate && resourceKind(resource)==='model'
      ? indexResources(await this.validate()).get(resource) : this.entries.get(resource);
    this.guard(actor);
    check(entry, 'not_found');
    const disk = await this.disk(entry.path);
    const live = await this.rpc(entry.path);
    this.guard(actor);
    check(!live || (live.path === entry.path && !live.locked && live.disk === disk.hash), 'conflict');
    if (resource === this.active) {
      check(live?.active && live.handle === this.handle, 'conflict');
      this.last = live;
    } else if (this.projectItems && entry.kind === 'item') {
      // A closed item stays closed during preview. Only the authorized commit
      // may create a normal editor buffer, conditional on this exact disk hash.
      this.last = live ?? { path:entry.path, handle:'', active:false, locked:false, revision:0,
        disk:disk.hash, text:disk.content.replace(/^\uFEFF/,''), dirty:false };
      return { resource, revision:this.last.revision, dirty:this.last.dirty, text:this.last.text };
    }
    return { resource, revision: live?.revision ?? 0, dirty: live?.dirty ?? false, text: live?.text ?? disk.content };
  }
  // The editor displays virtual references. Only the live VFS may reverse a
  // known link to the exact native token. Unrelated text must stay byte-exact.
  nativeText(path:string,text:string) {
    const fs=this.currentVfs?.(),address=fs?.path(path);
    return fs&&address?fs.text(address,text,'write'):text;
  }
  async persisted(actor: Identity, resource:string) {
    this.guard(actor);
    check(resourceKind(resource)==='item' && this.catalog.roots.bp!==undefined,'denied');
    const path=this.catalog.roots.bp+resource.slice(3);
    check(path.split('/').every(publicName),'denied');
    const disk=await this.disk(path);
    return {path, hash:disk.hash, text:disk.content};
  }
  private remember(operation:string, result:Dict) {
    this.receipts.set(operation, result);
    if (this.receipts.size > 256) this.receipts.delete(this.receipts.keys().next().value!);
    return result;
  }
  trackCreated(ctx:Invocation, resource:string, entry:Entry, catalog:LibraryCatalog) {
    this.guard(ctx.identity);
    const receipt=this.receipts.get(ctx.operation);
    check(receipt?.created && receipt.resource===resource && entry.path===this.catalog.roots.bp+resource.slice(3) &&
      entry.hash===receipt.hash && entry.kind==='item','verification_failed');
    this.catalog={...this.catalog,locations:catalog.locations};
    this.entries.set(resource,entry);
  }
  trackDeleted(paths:Set<string>) {
    for (const [key,entry] of this.entries) if (paths.has(entry.path)) this.entries.delete(key);
    if (this.last && paths.has(this.last.path)) this.last=undefined;
  }
  async importTexture(ctx:Invocation, resource:string, input:AssetInput, hash:string) {
    this.guard(ctx.identity);
    check(this.api.importAsset && ctx.identity.actor==='editor' && ctx.reviewed?.target===resource &&
      !this.receipts.has(ctx.operation) && !input.replace && input.options.kind==='texture','denied');
    ctx.assertCurrent();
    const path=await this.api.importAsset(this.project.id,input);
    this.remember(ctx.operation,{resource,path,hash,saved:true,platform:input.creationScope!,...(input.virtualFolder!==undefined?{virtualFolder:input.virtualFolder}:{})});
    return this.receipt(ctx.identity,ctx.operation)!;
  }
  async createItem(ctx:Invocation, resource:string, text:string, resources:ResourceSave) {
    this.guard(ctx.identity);
    const root=this.catalog.roots.bp;
    check(ctx.identity.actor==='editor' && root!==undefined && this.api.saveDocument &&
      resourceKind(resource)==='item' && !this.entries.has(resource) && !this.receipts.has(ctx.operation) &&
      ctx.reviewed?.target===resource && bytes(text)<=524288,'denied');
    const path=root+resource.slice(3);
    check(path.split('/').every(publicName),'denied');
    ctx.assertCurrent();
    const result=await this.api.saveDocument(this.project.id,path,text,null,
      resources.files.length || resources.icon || resources.placement || resources.creationScope ? resources : true);
    check(result.status==='saved','conflict');
    const receipt={resource,revision:0,hash:result.hash,changed:true,saved:true,created:true};
    const file=await fileIdentity(this.project.project.path,path).catch(()=>null);
    this.remember(ctx.operation,{...receipt,proof:{file,path,thread:ctx.identity.session,tree:resources.placement?.nextTreeHash??this.catalog.treeHash,
      icon:resources.icon?.pending ? resources.icon : null}});
    return receipt;
  }
  async applyDocument(ctx:Invocation, before:LiveDocument, text:string, save:boolean, applyAndSave=false) {
    this.guard(ctx.identity);
    const roots=this.catalog.roots;
    const manifest=manifestRole(before.path,roots);
    const resource=manifest?manifest.toUpperCase()+'/manifest.json':logical(before.path,roots);
    check(ctx.identity.actor==='editor' && resource && (manifest || editable(resource)) &&
      ctx.reviewed?.target===resource && !this.receipts.has(ctx.operation) && ctx.expiresAt &&
      !before.locked && bytes(text)<=524288,'conflict');
    const disk=await this.disk(before.path);
    check(disk.hash===before.disk,'conflict');
    const review=ctx.reviewed?.details;
    if (manifest==='rp' && object(review) && review.kind==='subpackManifest') {
      const change=subpackChange(disk.content,text);
      check(change && object(review.subpackEdit) && canonical(change)===canonical(review.subpackEdit),'denied');
    } else if (manifest && object(review) && review.kind==='packVersion') {
      check(object(review.packEdit),'denied');
      const other=roots[manifest==='bp'?'rp':'bp'];
      const path=other!==undefined?other+'manifest.json':undefined;
      const peer=path && review.packEdit.action==='syncDependency'?packIdentity(path,strictJson((await this.disk(path)).content)):undefined;
      const change=packChange(disk.content,text,peer);
      check(change && canonical(change)===canonical(review.packEdit),'denied');
    } else if (manifest) {
      check(manifest==='rp','denied');
      const change=renderingChange(disk.content,text,this.project.project);
      check(change && object(review) && review.kind==='renderManifest' && object(review.renderPbr) &&
        review.renderPbr.enable===change.enable && review.renderPbr.raiseEngine===change.raiseEngine,'denied');
    }
    const projected=structurePath(before.path)||object(review)&&review.kind==='block';
    const expected=save && projected && object(review) ? review.nextHash : digest(text);
    check(typeof expected==='string','conflict');
    ctx.assertCurrent();
    const after=await this.rpc(before.path,{before,save,native:true,applyAndSave,replacement:text,
      operation:ctx.operation,expires:ctx.expiresAt});
    check(after,'conflict');
    if (applyAndSave) return this.combined(ctx.operation,resource,before,after,text,expected);
    check(after.path===before.path && (before.handle ? after.handle===before.handle : !!after.handle) &&
      (save ? after.disk===expected : after.text===text && after.dirty),'uncertain');
    return this.remember(ctx.operation,{resource,path:before.path,hash:expected,saved:save,changed:true,
      revision:save ? before.revision : after.revision});
  }
  recordBatch(ctx:Invocation,result:Dict) {
    this.guard(ctx.identity);
    check(ctx.identity.actor==='editor' && ctx.reviewed?.target===result.resource &&
      !this.receipts.has(ctx.operation),'uncertain');
    return this.remember(ctx.operation,result);
  }
  private combined(operation:string,resource:string,before:LiveDocument,after:LiveDocument,text:string,expected=digest(text)) {
    check(after.path===before.path && (before.handle ? after.handle===before.handle : !!after.handle),'uncertain');
    const saved=after.disk===expected;
    return this.remember(operation,{resource,path:before.path,hash:expected,revision:after.revision,
      changed:true,saved,applyAndSave:true});
  }
  async compareAndApply(actor: Identity, change: DraftChange, guard: CommitGuard, save=false, resources?:ResourceSave, applyAndSave=false) {
    this.guard(actor);
    const before = this.last;
    check(
      actor.actor === 'editor' &&
        before &&
        (this.active === change.resource
          ? before.active && before.handle === this.handle
          : this.projectItems && this.entries.get(change.resource)?.kind === 'item') &&
        before.path === this.entries.get(change.resource)?.path &&
        !this.receipts.has(change.operation) &&
        change.revision === before.revision &&
        digest(before.text) === change.beforeHash,
      'conflict'
    );
    // Re-check the session's metadata hash as well as the native file at the
    // final commit boundary, even if the OS watcher missed the notification.
    if (this.validate) {
      try {
        await this.validate();
      } catch {
        check(false, 'conflict');
      }
    }
    const disk = await this.disk(before.path);
    check(disk.hash === before.disk && bytes(change.replacement) <= 524288, 'conflict');
    guard.assertCurrent();
    check(Date.now() < guard.expiresAt, 'denied');
    const after = await this.rpc(before.path, {
      before,
      save,
      applyAndSave,
      // The exact indexed closed item has already passed the Host CAS and
      // the reviewed operation's live deadline; use the renderer's native
      // authorization branch, never a blanket permission upgrade.
      ...(this.projectItems&&this.active!==change.resource&&this.entries.get(change.resource)?.kind==='item'?{native:true}:{}),
      resources,
      replacement: change.replacement,
      operation: change.operation,
      expires: guard.expiresAt,
    });
    check(after, 'conflict');
    if (applyAndSave) return this.combined(change.operation,change.resource,before,after,change.replacement);
    if (save) {
      // A keystroke during the write can leave a newer dirty buffer. This receipt
      // describes only the committed version, never that newer buffer.
      check(after.disk === digest(change.replacement), 'uncertain');
      return this.remember(change.operation,{resource:change.resource,hash:after.disk,
        revision:before.revision,changed:true,saved:true});
    }
    check((before.handle ? after.handle === before.handle : !!after.handle) &&
      after.path === before.path && after.text === change.replacement, 'uncertain');
    const receipt = {
      resource: change.resource,
      hash: digest(after.text),
      revision: after.revision,
      changed: before.text !== after.text,
      saved: false,
    };
    return this.remember(change.operation,receipt);
  }
  receipt(actor: Identity, operation: string) {
    this.guard(actor);
    const row=this.receipts.get(operation);
    if (!row) return;
    const {proof,...result}=row;
    return result;
  }
  async diagnostics(ctx: Invocation, revision:number, resource=this.active): Promise<Dict> {
    check(resource===this.active || this.projectItems,'denied');
    const snap = await this.read(ctx.identity, resource);
    check(snap.revision===revision,'conflict');
    let view=this.last!;
    const deadline=performance.now()+diagnosticWaitMs;
    while (!view.diagnostics && performance.now()<deadline) {
      await delay(100,undefined,{signal:ctx.signal});
      ctx.assertCurrent();
      const next=await this.rpc(view.path);
      check(next && next.active===view.active && next.handle===view.handle && next.path===view.path &&
        next.disk===view.disk && next.revision===revision && !next.locked,'conflict');
      view=next;
    }
    check(view.diagnostics,'not_ready');
    const {errors,warnings,other,lines}=view.diagnostics;
    return {resource,revision,errors,warnings,other,lines};
  }
  observations(): ReadTool[] {
    const tools: ReadTool[] = [];
    if (!this.active) return tools;
    tools.push(
      {
        name: 'inspector',
        version: '1',
        access: 'read',
        input: shape(),
        description: 'Inspect the active resource and its current editor properties.',
        run: async (_, ctx) => {
          const snap = await this.read(ctx.identity, this.active);
          return { resource: this.active, revision: snap.revision, dirty: snap.dirty, ...this.last!.inspector };
        },
      },
      {
        name: 'diagnostic_summary',
        version: '1',
        access: 'read',
        input: shape(),
        description: 'Check the active resource for language-service errors at the exact current revision.',
        run: async (_, ctx) => {
          const snap = await this.read(ctx.identity, this.active);
          return this.diagnostics(ctx,snap.revision);
        },
      }
    );
    return tools;
  }
}
