import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { ProjectChange } from '../../application/contracts';
import { nativePart } from '../../files';
import { fileHash } from '../node/files';
import { limits } from '../../kernel/paths';
import type { NativeProject } from '../../application/nativeProject';

interface LanguageMonitor {
  send(message: { type: 'refresh' }): Promise<unknown>;
  watched(paths: string[], renamed: boolean): Promise<void>;
}

interface WatchContext {
  session:()=>string|undefined;
  owner:()=>NativeProject|undefined;
  language:()=>LanguageMonitor|undefined;
  revision:()=>number;
  queued:()=>Promise<void>;
  serialized<T>(operation:()=>Promise<T>):Promise<T>;
  invalidate:(relative?:string)=>void;
  changed:(owner:NativeProject,paths:string[])=>void;
  notify:(event:ProjectChange)=>void;
}

export function projectMonitor(host:WatchContext) {
  const {changed,invalidate,serialized,notify}=host;
  let sourceWatch: FSWatcher | undefined;
  let sourceTimer: NodeJS.Timeout | undefined;
  let refreshPending: (()=>Promise<void>) | undefined;
  let watcher: FSWatcher | undefined;
  let timer: NodeJS.Timeout | undefined;

  function monitor(id: string, folder: string) {
    const owner=host.owner();
    const paths = new Set<string>();
    const queued = new Set<ProjectChange>();
    let unnamed = false;
    let refresh = false;
    let revision = 0;
    try {
      watcher = watch(folder, { recursive: true }, (event, filename) => {
        if (host.session() !== id || owner !== host.owner()) return;
        if (filename) {
          const parts = filename.split(path.sep);
          if (parts.join('/') === 'lattice/project.json' || parts.join('/') === 'lattice/language.json') {
            invalidate();
            void host.language()?.send({ type: 'refresh' }).catch(() => {});
            return;
          }
          if (!parts.every(nativePart)) return;
          paths.add(parts.join('/'));
        }
        if (!filename) unnamed = true;
        const relative = filename?.split(path.sep).join('/');
        // Directory membership must be rediscovered after rename events,
        // including removal of binary assets which have no parsed row.
        invalidate(event==='rename' ? undefined : relative);
        const renamed = event === 'rename' || !filename;
        refresh ||= renamed;
        // Match the editor's refresh policy per event. A late directory
        // attribute change must not re-date a rename from the same batch.
        if (renamed || /\.(jsonc?|lang|[cm]?[jt]s|mcfunction)$/i.test(filename)) revision = host.revision();
        clearTimeout(timer);
        timer = setTimeout(() => {
          const event = {session:id,paths:Array.from(paths),refresh,revision};
          const named = owner && !unnamed;
          const publish = () => {
            if (named && !queued.delete(event)) return;
            if (host.session() !== id || owner !== host.owner()) return;
            void host.language()?.watched(event.paths,event.refresh).catch(() => {});
            notify(owner ? {...event,removed:event.paths.filter(key=>!owner.hash(key))} : event);
          };
          // A projected move first removes the old logical file. Never send
          // that intermediate state to an editor awaiting the commit result.
          if (owner) {
            if (named) queued.add(event);
            void host.queued().then(publish);
          } else publish();
          unnamed = false;
          paths.clear();
          refresh = false;
        }, 180);
      });
      watcher.on('error', () => {
        if (host.session() !== id || owner !== host.owner()) return;
        invalidate(); watcher?.close(); watcher = undefined;
      });
    } catch {
      // Unwatchable volumes still get explicit refresh and a pre-write content check.
    }
    // A successful source refresh already publishes a full catalog and language
    // refresh. Include every named mount event still waiting at that instant,
    // even unrelated edits and directory names. Never guess at later echoes.
    return (changes: string[]) => {
      const all = new Set(changes);
      if (!unnamed && paths.size) {
        clearTimeout(timer);
        for (const file of paths) all.add(file);
        paths.clear();
        refresh = false;
      }
      for (const event of queued) for (const file of event.paths) all.add(file);
      queued.clear();
      return [...all];
    };
  }

  function watchSource(owner: NativeProject, id: string, includeMount: ReturnType<typeof monitor>) {
    // A second writer's group transaction can outlast a debounce interval.
    // Watch the lock directory itself for its final removal, and retry a
    // rejected scan without ever promoting an intermediate snapshot.
    const current = () => owner === host.owner() && host.session() === id;
    let generation = 0;
    const pending = new Set<string>();
    async function flush() {
      if (!current() || !pending.size) return;
      const batch = [...pending];
      pending.clear();
      try {
        const before = owner.store.snapshot;
        // An external transaction may start as soon as our source lock
        // drops, while the old UI projection is still being synchronized.
        // Keep those events and suppress only byte-proven local echoes.
        const paths = batch.filter(key=>key !== '.modlattice-transaction');
        let dirty = !paths.length;
        for (const key of paths) {
          const hash = before.hashes.get(key);
          if (!hash || await fileHash(path.join(owner.source,key),limits.json) !== hash) {
            dirty = true;
            break;
          }
        }
        if (!dirty) return;
        await owner.history('refresh');
        if (current() && owner.store.snapshot !== before) changed(owner,includeMount(owner.changed));
      } catch (error) {
        for (const key of batch) pending.add(key);
        throw error;
      }
    }
    refreshPending = flush;
    function enqueue(attempt = 0) {
      if (!current()) return;
      const ticket = ++generation;
      clearTimeout(sourceTimer);
      sourceTimer = setTimeout(() => {
        if (!current() || ticket !== generation) return;
        void serialized(flush).catch(() => {
          if (!current() || ticket !== generation) return;
          if (attempt < 8) return enqueue(attempt + 1);
          invalidate();
          notify({ session:id,paths:[],refresh:true,revision:host.revision() });
        });
      }, Math.min(1000,180 * (attempt + 1)));
    }
    try {
      sourceWatch = watch(owner.source, { recursive: true }, (_event, file) => {
        if (!current() || file?.startsWith('.modlattice-transaction' + path.sep)) return;
        if(file && /^\.modlattice[\\/]artwork(?:[\\/]|$)/i.test(file))return;
        pending.add(file?.split(path.sep).join('/') ?? '');
        enqueue();
      });
      sourceWatch.on('error', () => {
        if (!current()) return;
        sourceWatch?.close(); sourceWatch = undefined;
        clearTimeout(sourceTimer);
        sourceTimer = setTimeout(() => {
          if (!current()) return;
          pending.add('');
          enqueue();
          watchSource(owner,id,includeMount);
        },500);
      });
    } catch { /* Unwatchable roots still have full CAS checks and explicit refresh. */ }
  }

  function stop() {
    watcher?.close();
    watcher = undefined;
    sourceWatch?.close();
    refreshPending = undefined;
    sourceWatch = undefined;
    clearTimeout(sourceTimer);
    clearTimeout(timer);
  }
  function start(id:string,folder:string,owner?:NativeProject) {
    const includeMount=monitor(id,folder);
    if(owner)watchSource(owner,id,includeMount);
  }
  return {start,stop,get active(){return !!watcher;},flush:()=>refreshPending?.()};
}
