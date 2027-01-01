import path from 'node:path';
import { lstat } from 'node:fs/promises';
import type { ProjectInfo, Resource } from '../../../api';
import { buildCatalog, detectRoots } from '../catalog';
import type { Kind, Roots } from '../bedrock';
import { projectFile, resources } from '../../../files';
import { readDisk } from '../editor/disk';
import { conflict } from '../../../changes';
import { diagnostic, failure } from '../../../i18n';
import { ReferenceGraph, type Facts, type ReferenceQuery } from './graph';
import { decodeJSON, empty, scan, sourceKind } from './scan';

interface Cached {
  stamp: string;
  text: string;
  hash: string;
  value?: unknown;
  error?: unknown;
}
async function stamp(root: string, relative: string) {
  const info = await lstat(path.join(root,relative), { bigint:true });
  if (!info.isFile() || info.isSymbolicLink()) throw failure('errors.links');
  return [info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].join('/');
}

// Keep parsed native data and reverse edges local to one workspace session.
// Destructive operations always reconcile directory membership and file stamps.
// Ordinary queries can use a watcher-covered generation without any pack reads.
export class ReferenceIndex {
  graph = new ReferenceGraph();
  roots: Roots = {};
  entries: Resource[] = [];
  private cache = new Map<string, Cached>();
  private invalid = new Set<string>();
  private generation = 0;
  private current = -1;
  private project = '';
  private version = '';
  stats = { scans:0, reads:0, parsed:0, reused:0, queries:0, deltas:0 };
  invalidate(relative?: string) {
    this.generation++;
    if (relative) this.invalid.add(relative);
    if (!relative || !this.graph.files.has(relative) || /(?:^|\/)manifest\.json$/i.test(relative)) this.current = -1;
  }
  hash(relative:string) { return this.cache.get(relative)?.hash; }
  get fresh() { return this.generation === this.current; }
  native(relative: string) {
    const row = this.cache.get(relative);
    if (row?.error) throw row.error;
    return row;
  }
  model = (id:string) => {
    const defs = this.graph.resolve('model',id);
    return defs.length === 1 ? this.graph.files.get(defs[0].path)?.models?.get(id) : undefined;
  };
  parse(relative:string, text:string, value?:unknown) {
    return scan(relative,this.roots,text,value,this.model);
  }
  private update(relative:string,kind:Kind) {
    const row = this.cache.get(relative);
    const file = row?.error ? empty(relative,kind) : this.parse(relative,row?.text ?? '',row?.value);
    if (row?.error) file.issue = diagnostic(row.error);
    this.stats.parsed++;
    this.graph.replace(relative,file);
  }
  async sync(project:ProjectInfo, signal?:AbortSignal, strict = true, watched = false):Promise<this> {
    // Only a previous complete traversal can seed a delta. New paths,
    // manifest changes and watcher resets always rediscover pack roots.
    const delta = watched && this.current>=0 && this.project===project.path && this.version===project.version;
    if (delta && this.fresh) return this;
    const generation = this.generation;
    const entries = delta ? this.entries : await resources(project.path,strict,signal);
    const roots = delta ? this.roots : await detectRoots(project,entries,signal);
    signal?.throwIfAborted();
    if (this.project !== project.path || this.version!==project.version || roots.bp !== this.roots.bp || roots.rp !== this.roots.rp || roots.world !== this.roots.world) {
      this.project = project.path;
      this.version = project.version;
      this.graph = new ReferenceGraph(project);
      this.cache.clear();
      this.roots = roots;
    }
    if (delta) this.stats.deltas++;
    else this.stats.scans++;
    this.current = -1;
    const invalid = this.invalid;
    this.invalid = new Set();
    const files = new Map<string,Kind>();
    if (delta) for (const p of invalid) files.set(p,this.graph.files.get(p)!.kind);
    else for (const row of entries) {
      if (row.folder || roots.world) continue;
      const kind = sourceKind(row.path,roots);
      if (kind) files.set(row.path,kind);
    }
    const changed = new Map<string,Cached | undefined>();
    const work = files.entries();
    const worker = async () => {
      for (const [relative,kind] of work) {
        if (signal?.aborted) return;
        // Translation strings are already loaded by the table. The filename
        // alone supplies this declaration, even for a multi-megabyte .lang.
        if (kind === 'texture' || kind === 'audio' || relative.endsWith('.lang')) {
          if (!this.graph.files.has(relative)) changed.set(relative,undefined);
          continue;
        }
        const old = this.cache.get(relative);
        try {
          const before = await stamp(project.path,relative);
          if (!invalid.has(relative) && old && old.stamp === before) {
            this.stats.reused++;
            continue;
          }
          this.stats.reads++;
          const disk = await readDisk(await projectFile(project.path,relative));
          if (before !== await stamp(project.path,relative)) throw conflict();
          if (old?.hash === disk.hash) {
            old.stamp = before;
            continue;
          }
          const row: Cached = { stamp:before, text:disk.content, hash:disk.hash };
          if (/\.(?:jsonc?|mcstructure)$/i.test(relative)) {
            try { row.value = decodeJSON(relative,row.text); }
            catch (error) { row.error = error; }
          }
          changed.set(relative,row);
        } catch (error) { changed.set(relative,{stamp:'',text:'',hash:'',error}); }
      }
    };
    await Promise.all(Array.from({length:Math.min(12,files.size)},worker));
    signal?.throwIfAborted();
    if (delta && [...changed.values()].some(row=>row?.stamp==='')) return this.sync(project,signal,strict);
    const models = new Set<string>();
    const affected = new Set<string>();
    const modelIds = (old?:Facts) => {
      if (old?.kind === 'model') for (const d of old.definitions) models.add(d.id);
    };
    if (!delta) for (const [p,old] of this.graph.files) if (!files.has(p)) {
      modelIds(old);
      this.graph.replace(p);
      this.cache.delete(p);
    }
    for (const [p,kind] of files) if (changed.has(p)) {
      const data = changed.get(p);
      if (data) this.cache.set(p,data);
      if (kind==='block') affected.add(p);
      else {
        modelIds(this.graph.files.get(p));
        this.update(p,kind);
        modelIds(this.graph.files.get(p));
      }
    }
    for (const id of models) for (const u of this.graph.uses('model',id))
      if ((files.get(u.path) ?? this.graph.files.get(u.path)?.kind)==='block') affected.add(u.path);
    for (const p of affected) this.update(p,'block');
    this.entries = entries;
    if (generation === this.generation && (strict || delta)) this.current = generation;
    return this;
  }
  async catalog(project:ProjectInfo, signal?:AbortSignal, strict = true, watched=false) {
    await this.sync(project,signal,strict,watched);
    return buildCatalog(project,this.entries,signal,this);
  }
  assertComplete(excluded?: Set<string>) {
    const issue = this.graph.issues(excluded)[0];
    if (issue) throw failure('errors.file',{path:issue.path,reason:issue.reason});
  }
  // Files being written already have hash preconditions. Reconcile *other*
  // consumers after the transaction's backups, before its first write.
  async verify(project:ProjectInfo) {
    const before = new Map(this.graph.files);
    // A delayed filesystem notification from a preceding commit can arrive
    // during the scan. Only retry a stale generation with identical facts.
    // Never rebase the plan, or repeat a write using a newer hash.
    for (let pass=0;pass<3;pass++) {
      await this.sync(project);
      for (const [path,facts] of before) if (this.graph.files.get(path)!==facts)
        throw failure('errors.file',{path,reason:diagnostic(conflict())});
      if (before.size!==this.graph.files.size) throw conflict();
      if (this.fresh) return;
    }
    throw conflict();
  }
  query(input:ReferenceQuery, excluded:Set<string>, overlay?:(drafts:Facts[])=>Facts[]) {
    this.stats.queries++;
    const overlays = (input.drafts ?? []).filter(d=>this.graph.files.has(d.path)).map(d=>this.parse(d.path,d.text));
    const dirtyModels = overlays.filter(f=>f.kind==='model');
    return this.graph.overlay([...overlay?.(overlays) ?? [],...dirtyModels],()=>{
      const blocks:Facts[] = [];
      if (dirtyModels.length) {
        const drafts = new Map(input.drafts?.map(d=>[d.path,d.text]));
        for (const [p,f] of this.graph.files) if (f.kind==='block' && (drafts.has(p) || !f.issue))
          blocks.push(this.parse(p,drafts.get(p) ?? this.native(p)!.text));
      }
      return this.graph.overlay([...overlays,...blocks],()=>{
        const report = this.graph.query(input,excluded);
        const bp = this.roots.bp;
        const manifest = bp+'manifest.json';
        if (bp!==undefined && !this.graph.files.get(manifest)?.uses.some(u=>u.type==='script')) {
          for (const path of input.paths) {
            const target = this.graph.files.get(path)?.definitions[0];
            if (target?.type!=='script' || target.id!=='scripts/main.js') continue;
            if ([...this.graph.files.values()].some(f=>f.kind==='script' && f.path.startsWith(bp+'scripts/') && !excluded.has(f.path)))
              report.users.push({kind:'script',id:target.id,path:manifest,field:['modules'],target,via:[],implicit:true});
          }
        }
        return report;
      });
    });
  }
  // A file save or reimport may not silently drop a declaration in use in
  // another file. Check every definition, including non-primary clips.
  guard(next:Facts) {
    if (next.issue) throw failure('errors.file',{path:next.path,reason:next.issue});
    if (next.variant) {
      const {folder,base,facts}=next.variant;
      const view=this.graph.forVariant(folder);
      return this.guardView(view,facts,view.files.get(next.path)??view.files.get(base));
    }
    const removed=this.guardView(this.graph,next,this.graph.files.get(next.path));
    for (const [folder,rows] of this.graph.variants) if (!rows.has(next.path)) {
      const view=this.graph.forVariant(folder);
      this.guardView(view,next,view.files.get(next.path));
    }
    return removed;
  }
  private guardView(graph:ReferenceGraph,next:Facts,old?:Facts) {
    const ids = new Set<string>();
    for (const d of next.definitions) {
      const key = d.type+'\0'+d.id;
      const existed = old?.definitions.some(o=>o.type===d.type && o.id===d.id);
      if (ids.has(key) || !existed && graph.resolve(d.type,d.id).some(other=>other.path!==next.path))
        throw failure('errors.duplicateId',{id:d.id});
      ids.add(key);
    }
    if (!old) return false;
    const removed = old.definitions.filter(d=>!next.definitions.some(n=>n.type===d.type && n.id===d.id));
    for (const d of removed) {
      const use = [...graph.uses(d.type,d.id)].find(u=>u.path!==next.path && u.path!==old.path);
      if (use) throw failure('errors.reference',{path:describe(use.path,use.field,d.id)});
    }
    return !!removed.length;
  }
  namesUsed(names:Set<string>, excluded:Set<string>) {
    for (const [p,row] of this.cache) {
      if (excluded.has(p) || !names.size) continue;
      for (const key of names) if (row.text.includes(key)) names.delete(key);
    }
  }
}
export function describe(path:string,field:(string|number)[],id:string) {
  return [path,field.join(' / '),id].filter(Boolean).join(' · ');
}
