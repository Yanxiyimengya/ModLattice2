import {ResourceCache} from '../../electron/application/resourceCache';
import { failure, EditorError } from '../../electron/i18n';
import {previewModelSource} from './renderer/legacyGeometry';
import { inject, watch, onBeforeUnmount, provide, type InjectionKey, type ShallowRef } from 'vue';
import type { Catalog } from '../../electron/platforms/bedrock/bedrock';
import type { DiskFile } from '../../electron/api';
import { pngSize } from '../../electron/texture';
import type { PreviewJob as Job } from './preview.worker';
import { createModelPreviews, type ModelPreviews } from './modelPreviews';
import { createThumbnails, iconEdge } from './thumbnails';
import { previewReads } from './previewReads';
import PreviewWorker from './preview.worker?worker';
import { blockMeshVersion, meshVersion, readPacket, spriteMeshVersion } from './renderer/packet';

type Task = { job: Job; resolve: (data: Uint8Array) => void; reject: (err: Error) => void };
const key: InjectionKey<ReturnType<typeof createCache>> = Symbol('preview-cache');
const hash = async (source: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
export function providePreviews(session: string, catalog: ShallowRef<Catalog>, target: () => string, project: string) {
  const cache = createCache(session, catalog, target, createModelPreviews(project,catalog));
  provide(key, cache);
  return cache;
}
export const usePreviews = () => inject(key)!;

function createCache(session: string, catalog: ShallowRef<Catalog>, target: () => string, modelPreviews: ModelPreviews) {
  const queue: Task[] = [];
  let running: Task | undefined;
  let worker: Worker | undefined;
  let disposed = false;
  let paused = false;
  const reads=previewReads(file=>window.desktop.readDocument(session,file),()=>failure('preview.closed'));
  type Cached = { data: Uint8Array; hit: boolean; key: string };
  const inflight = new Map<string, { work: Promise<Cached>; current: () => boolean }>();
  const meshes = new Map<string, Uint8Array>();
  let meshBytes = 0;
  let live=new Set(catalog.value.objects.map(o=>o.path));
  const owners=new ResourceCache(key=>{
    const mesh=meshes.get(key);
    if(mesh){meshBytes-=mesh.byteLength;meshes.delete(key);}
    thumbnails.evict(key);
    void window.desktop.previewCache(session,key,null).catch(()=>{});
  });
  function own(path:string,slot:string,key:string){
    if(disposed)return;
    owners.retain(path,slot,key);
    // A render may complete after its source was deleted.
    if(!live.has(path))owners.forget([path]);
  }
  function retain(id: string, bytes: Uint8Array) {
    if (disposed) return;
    readPacket(bytes);
    const old=meshes.get(id);
    if (old && meshes.delete(id)) meshBytes -= old.byteLength;
    meshes.set(id, bytes);
    meshBytes += bytes.byteLength;
    while (meshBytes > 24 * 1024 * 1024 || meshes.size > 24) {
      const oldest = meshes.keys().next().value!;
      meshBytes -= meshes.get(oldest)!.byteLength;
      meshes.delete(oldest);
    }
  }
  function pump() {
    if (running || disposed || !queue.length) return;
    if (!worker) {
      worker = new PreviewWorker();
      worker.onmessage = ({ data }) => {
        if (data.error) running?.reject(typeof data.error === 'string' ? new Error(data.error) : new EditorError(data.error));
        else running?.resolve(data.result);
        running = undefined;
        pump();
      };
      worker.onerror = (e) => {
        running?.reject(new Error(e.message));
        running = undefined;
        worker?.terminate();
        worker = undefined;
        pump();
      };
    }
    running = queue.shift()!;
    worker.postMessage(running.job);
  }
  function generate(job: Job) {
    return new Promise<Uint8Array>((resolve, reject) => {
      if (disposed) return reject(failure('preview.closed'));
      const task = { job, resolve, reject };
      if (job.type === 'thumb') queue.push(task);
      else queue.unshift(task);
      pump();
    });
  }
  function settings(path: string) {
    const r = catalog.value.imports[path];
    return [r?.kind, r?.scale, r?.algorithm, r?.preview, r?.loop];
  }
  function ensureOpen() {
    if (disposed) throw failure('preview.closed');
  }
  async function request(job: Job, fingerprint: string, path: string) {
    const version = job.block ? blockMeshVersion
      : job.model ? meshVersion
      : job.type === 'mesh' ? spriteMeshVersion
      : 'preview-5';
    const key =
      (await hash(JSON.stringify([version, job.type, job.model, job.id, job.edge, fingerprint, settings(path)]))) +
      '.' +
      job.type;
    const result=await cached(key, async () => job);
    own(path,JSON.stringify([job.type,job.model,job.id,job.edge]),key);
    return result;
  }
  async function cached(key: string, prepare: () => Promise<Job>, current = () => true, expectedEdge?: number) {
    ensureOpen();
    const hot = meshes.get(key);
    if (hot) {
      retain(key, hot);
      return { data: hot, hit: true, key };
    }
    const pending = inflight.get(key);
    if (pending) {
      try {
        return await pending.work;
      } catch (error) {
        // Identical content can arrive from distinct paths. The first row
        // may have disappeared before its source was prepared. Let a still
        // visible caller take over, but never retry actual render failures.
        if (disposed || pending.current() || !current()) throw error;
      }
    }
    const work = (async () => {
      const cached = paused ? null : await window.desktop.previewCache(session, key).catch(() => null);
      if (cached) {
        try {
          if (key.endsWith('.mesh')) retain(key, cached);
          if (expectedEdge) {
            const size = pngSize(cached);
            if (size.width !== expectedEdge || size.height !== expectedEdge) throw failure('errors.png');
          }
          return { data: cached, hit: true, key };
        } catch {
          /* A stale or malformed payload is a cache miss. */
        }
      }
      ensureOpen();
      if (!current()) throw failure('preview.closed');
      const job = await prepare();
      if (!current()) throw failure('preview.closed');
      const data = await generate(job);
      ensureOpen();
      if (job.type === 'mesh') retain(key, data);
      // Read-only projects can still preview in memory.
      if (!paused && current()) await window.desktop.previewCache(session, key, data).catch(() => null);
      return { data, hit: false, key };
    })();
    inflight.set(key, { work, current });
    try {
      return await work;
    } finally {
      inflight.delete(key);
    }
  }
  function imageUrl(data: Uint8Array) {
    let bytes = '';
    for (let at = 0; at < data.length; at += 8192) bytes += String.fromCharCode(...data.subarray(at, at + 8192));
    return 'data:image/png;base64,' + btoa(bytes);
  }
  async function preview(path: string, disk: DiskFile, edge: number) {
    const { data, hit, key } = await request(
      { type: 'preview', source: disk.content, model: false, id: '', edge },
      disk.hash,
      path
    );
    return { url: imageUrl(data), hit, key };
  }
  const thumbnails = createThumbnails(session, catalog, target, modelPreviews, async (signature, edge, prepare, current) => {
    // Larger block renders share the preview budget, never evict tree thumbnails.
    const key = await hash(signature) + (edge === iconEdge ? '.thumb' : '.preview');
    const result = await cached(key, prepare, current, edge);
    return { url: imageUrl(result.data), hit: result.hit, key };
  },reads.read,own);
  watch(catalog,next=>{
    live=new Set(next.objects.map(o=>o.path));
    owners.prune(live);
  });
  async function mesh(path: string, model: boolean, id: string, disk: Pick<DiskFile, 'content'> & { hash?: string }, block = false,
    texture?:Pick<DiskFile,'content'|'hash'>) {
    const source=model?await previewModelSource(catalog.value,disk.content,id,reads.read):disk.content;
    const image=model && texture && source.includes('"texture_meshes"') ? texture : undefined;
    const key=source===disk.content&&disk.hash || await hash(source);
    return request({type:'mesh',model,id,source,block,meshImage:image?.content},image?key+':'+image.hash:key,path);
  }
  onBeforeUnmount(() => {
    disposed = true;
    reads.dispose();
    const error = failure('preview.closed');
    running?.reject(error);
    for (const task of queue) task.reject(error);
    worker?.terminate();
    queue.length = 0;
    inflight.clear();
    meshes.clear();
  });
  return {
    catalog, modelPreviews,
    forget(paths:Set<string>){for(const path of paths)live.delete(path);owners.forget(paths);modelPreviews.forget(paths);},
    readDisk:reads.read,
    pauseCache(value:boolean) { paused = value; reads.pause(value); },
    ...thumbnails,
    preview,
    mesh,
    settingsKey: (path: string) => JSON.stringify(settings(path)),
  };
}
