import { computed, onBeforeUnmount, ref, shallowReactive, type ShallowRef } from 'vue';
import type { Catalog } from '../../electron/platforms/bedrock/bedrock';
import type { DiskFile } from '../../electron/api';
import { validDimensions } from '../../electron/texture';
import type { ModelPreviews } from './modelPreviews';
import { iconSources, type IconSource, type ResourceRef } from './iconSources';
import type { PreviewJob } from './preview.worker';
import { builtinSource } from './renderer/resolve';
import {geometryDependencies,previewModelSource} from './renderer/legacyGeometry';
import { blockMeshVersion, meshVersion } from './renderer/packet';

export const iconEdge = 32;
const blockEdge = 128;
const iconVersion = 'inventory-1';
interface Thumbnail {
  url: string;
  hit: boolean;
  key: string;
}
type Bake = (signature: string, edge: number, prepare: () => Promise<PreviewJob>, current: () => boolean) => Promise<Thumbnail>;
type Request = { ref: ResourceRef; signal?: AbortSignal };
interface Task {
  stamp: string;
  source: IconSource;
  edge: number;
  clients: Request[];
  promise: Promise<Thumbnail | undefined>;
  finish: (value?: Thumbnail) => void;
  idle: boolean;
}

export function createThumbnails(session: string, catalog: ShallowRef<Catalog>, target: () => string, models: ModelPreviews, bake: Bake,
  readDisk:(path:string)=>Promise<DiskFile>,retain:(path:string,slot:string,key:string)=>void) {
  const index = computed(() => iconSources(catalog.value, target(), models.index.value));
  const revisions = shallowReactive(new Map<string, number>());
  const refreshId = ref(0);
  const pending = new Map<string, Task>();
  const waiting = new Set<Task>();
  const memory = new Map<string, Thumbnail>();
  const reads = new Map<string, Promise<DiskFile>>();
  let bytes = 0,
    active = 0,
    idle = 0,
    revision = 0;
  let closed = false;

  function settings(path?: string) {
    const rule = path && catalog.value.imports[path];
    return rule ? [rule.scale, rule.algorithm, rule.preview] : [];
  }
  function describe(ref: ResourceRef, blockPreview = false) {
    const entry = index.value.entry(ref);
    if (!entry) return;
    const source = index.value.source(entry, typeof ref === 'object' && 'path' in ref ? ref : undefined);
    const identity = { session, path: entry.path, kind: entry.kind, id: entry.id };
    if (!source) return { identity };
    const { texture, model } = source;
    const edge = blockPreview && entry.kind === 'block' ? blockEdge : iconEdge;
    // This in-session stamp drives subscriptions. Only resolved dependencies
    // participate, so an unrelated catalog edit never blanks a rendered row.
    const dependency = (file: string) => [
      file,
      refreshId.value,
      revisions.get(file),
      catalog.value.imports[file]?.output,
      settings(file),
    ];
    const stamp = JSON.stringify(
      texture
        ? dependency(texture)
        : [
            edge,
            model?.path,
            model?.hash,
            geometryDependencies(catalog.value,model?.path,model?.id),
            model?.id,
            model?.style,
            settings(model?.path),
            [...model!.materials].map(([slot, spec]) => [slot, spec, dependency(spec.file)]),
          ]
    );
    return { identity, stamp, source, edge };
  }
  const stamp = (ref: ResourceRef, hd = false) => describe(ref,hd)?.stamp;

  function read(file: string) {
    const key = JSON.stringify([file, refreshId.value, revisions.get(file)]);
    let task = reads.get(key);
    if (!task) {
      task = readDisk(file).finally(() => reads.delete(key));
      reads.set(key, task);
    }
    return task;
  }

  function current(task: Task) {
    return !closed && task.clients.some((c) => !c.signal?.aborted && stamp(c.ref,task.edge === blockEdge) === task.stamp);
  }

  async function render(task: Task) {
    if (!current(task)) return;
    const { texture, model } = task.source;
    const images = new Map<string, string>();
    const fingerprints = new Map<string, unknown>();
    const materials = [...(model?.materials ?? [])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    let pixels = 0,
      encoded = 0;
    const files = texture ? [texture] : materials.map(([, s]) => s.file);
    // Never trust an import record as the current native PNG digest.
    for (const file of new Set(files)) {
      const disk = await read(file);
      if (!current(task) || disk.kind !== 'png' || !validDimensions(disk.dimensions)) return;
      pixels += disk.dimensions!.width * disk.dimensions!.height;
      encoded += disk.bytes;
      if (pixels > 32 * 1024 * 1024 || encoded > 32 * 1024 * 1024) return;
      images.set(file, disk.content);
      fingerprints.set(file, [disk.hash, settings(file)]);
    }
    // Physical names, BP identifiers and labels are intentionally absent.
    // Binding a different atlas label to identical pixels reuses the same PNG.
    const signature = JSON.stringify([
      iconVersion,
      task.edge,
      texture
        ? fingerprints.get(texture)
        : [
            model!.style.shape === 'block' ? blockMeshVersion : meshVersion,
            model!.hash ?? builtinSource(model!.id,model!.format),
            geometryDependencies(catalog.value,model!.path,model!.id),
            model!.id,
            settings(model!.path),
            model!.style,
            materials.map(([slot, { file, ...material }]) => [slot, material, fingerprints.get(file)]),
          ],
    ]);
    const result = await bake(
      signature,
      task.edge,
      async () => {
        const base = { type: 'thumb', edge: task.edge } as const;
        if (!model) return { ...base, model: false, id: '', source: images.get(texture!)! };
        const disk = model.path ? await read(model.path) : undefined;
        if (disk && disk.hash !== model.hash) throw new Error('Model changed during thumbnail creation');
        return {
          ...base,
          model: true,
          id: model.id,
          block: model.style.shape === 'block',
          source: disk ? await previewModelSource(catalog.value,disk.content,model.id,read) : builtinSource(model.id,model.format),
          meshImage:disk?.content.includes('"texture_meshes"') && materials.length===1 ? images.get(materials[0][1].file):undefined,
          scene: { style: model.style, materials: model.materials, images },
        };
      },
      () => current(task)
    );
    if (!current(task)) return;
    memory.set(task.stamp, result);
    bytes += (task.stamp.length + result.url.length) * 2;
    while (memory.size > 512 || bytes > 4 * 1024 * 1024) {
      const first = memory.keys().next().value!;
      bytes -= (first.length + memory.get(first)!.url.length) * 2;
      memory.delete(first);
    }
    return result;
  }

  function pump(preheat = false) {
    if (closed) return;
    while (active < 2 && waiting.size) {
      const task =
        [...waiting].find((t) => !t.idle) ?? (preheat && !active ? waiting.values().next().value : undefined);
      if (!task) {
        if (!active && !idle)
          idle = requestIdleCallback(
            () => {
              idle = 0;
              pump(true);
            },
            { timeout: 750 }
          );
        break;
      }
      waiting.delete(task);
      active++;
      void render(task)
        .catch(() => undefined)
        .then((result) => {
          active--;
          pending.delete(task.stamp);
          task.finish(result);
          pump();
        });
    }
  }

  // Virtualized rows can paint a known URL on their first frame without
  // waiting for layout or an IntersectionObserver round trip.
  function peek(token?: string) {
    if (!token) return;
    const hot = memory.get(token);
    if (!hot) return;
    memory.delete(token);
    memory.set(token, hot);
    return { ...hot, hit: true };
  }

  async function thumbnail(ref: ResourceRef, signal?: AbortSignal, warm = false, blockPreview = false) {
    const description = describe(ref,blockPreview);
    if (closed || signal?.aborted || !description?.source || !description.stamp) return;
    const { stamp: token, source } = description;
    const keep=(image:Thumbnail)=>{
      retain(description.identity.path,JSON.stringify(['thumbnail',description.edge,source.model?.id]),image.key);
      return image;
    };
    const hot = peek(token);
    if (hot) return keep(hot);
    let task = pending.get(token);
    if (!task) {
      // Drop abandoned overscan as the virtual tree advances. It must never
      // crowd a newly visible row out of the queue.
      for (const queued of waiting) {
        if (queued.clients.some((client) => !client.signal?.aborted)) continue;
        waiting.delete(queued);
        pending.delete(queued.stamp);
        queued.finish();
      }
      if (waiting.size >= 128 || (warm && [...waiting].filter((t) => t.idle).length >= 12)) return;
      let finish!: Task['finish'];
      const promise = new Promise<Thumbnail | undefined>((resolve) => {
        finish = resolve;
      });
      task = { stamp: token, source, edge: description.edge, clients: [], promise, finish, idle: warm };
      pending.set(token, task);
      waiting.add(task);
    }
    task.clients.push({ ref, signal });
    if (!warm) task.idle = false;
    pump();
    const result = await task.promise;
    if (result && !closed && !signal?.aborted && stamp(ref,blockPreview) === token) return keep(result);
  }

  function recheck() {
    // Explicit refresh also works on volumes with no filesystem notifications.
    // Revalidate lazily. Keep the last good icon in view until verification.
    memory.clear();
    bytes = 0;
    revisions.clear();
    refreshId.value++;
  }
  function invalidate(paths: string[]) {
    for (const file of paths) {
      if (/\.(png|tga)$/i.test(file)) revisions.set(file, ++revision);
      if (revisions.size > 30000) recheck();
    }
  }
  const subscribers = new Map<Element, (visible: boolean) => void>();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) subscribers.get(entry.target)?.(entry.isIntersecting);
  });
  function observe(el: Element, update: (visible: boolean) => void) {
    subscribers.set(el, update);
    observer.observe(el);
    return () => {
      subscribers.delete(el);
      observer.unobserve(el);
    };
  }

  onBeforeUnmount(() => {
    closed = true;
    if (idle) cancelIdleCallback(idle);
    for (const task of pending.values()) task.finish();
    observer.disconnect();
    subscribers.clear();
    waiting.clear();
    pending.clear();
    memory.clear();
    reads.clear();
  });
  function evict(key:string){
    for(const [stamp,entry] of memory)if(entry.key===key){
      memory.delete(stamp);
      bytes-=(stamp.length+entry.url.length)*2;
    }
  }
  return { describe, thumbnail, peek, stamp, invalidate, recheck, refreshId, observe, evict };
}
