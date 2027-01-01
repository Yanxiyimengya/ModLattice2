import { failure, EditorError } from '../../electron/i18n';
import {geometryIds} from '../../electron/platforms/bedrock/native/geometry';
import { assetPath, isMotion, object, plugin, resourceJson, validStem, type Asset, type AssetInput, type Entry, type ImportOptions } from '../../electron/platforms/bedrock/bedrock';
import { classifyMotion, type MotionOwner } from '../../electron/platforms/bedrock/animation/classify';
import { animationOwner } from '../../electron/platforms/bedrock/controllers/binding';
import { client, root, spawn } from '../../electron/platforms/bedrock/entities/schema';
import { maxAssetBytes, pngSize, textureDefaults, textureOutput, type Algorithm, type Dimensions } from '../../electron/texture';
import TextureWorker from './texture.worker?worker';
import { readTga } from '../../electron/platforms/bedrock/native/tga';
export interface Source {
  file: File;
  stem: string;
  options: ImportOptions;
  choices: string[];
  needsPack?: boolean;
  nativeTexture?: boolean;
}
export const fileStem = (value: string) => value.split('/').at(-1)!.replace(/\.(geo|animation_controllers?|animation|particle)\.json$|\.[^.]+$/i, '');
export const normalizeStem = (value: string) => fileStem(value).toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^-+/, '');
export function asUrl(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
const base64 = (url: string) => url.slice(url.indexOf(',') + 1);
export function storedFile(data: string, name: string) {
  const type = /\.(ogg|wav)$/i.test(name) ? 'audio/' + name.split('.').at(-1) : /\.json$/i.test(name) ? 'application/json'
    : 'image/' + name.split('.').at(-1)?.replace(/jpg/i, 'jpeg');
  return new File([Uint8Array.from(atob(data), char => char.charCodeAt(0))], name, { type });
}

// Keep entity pairs in their existing dialog, but read references before
// processing the other files, regardless of picker/drop ordering.
export async function inspectGroup(list:File[]) {
  const entities:File[]=[], clients:File[]=[], sidecars:File[]=[], assets:File[]=[];
  const textures=new Set<string>(), models=new Set<string>();
  const owners: MotionOwner[]=[];
  for (const file of list) {
    if (/\.json$/i.test(file.name) && file.size<=4194304) {
      const text=await file.text();
      if (/minecraft:geometry|"geometry\./.test(text)) {
        try { if(geometryIds(resourceJson(text)).length)models.add(normalizeStem(file.name)); }
        catch { /* The importer reports malformed input per file. */ }
      }
      if (/minecraft:(?:entity|client_entity|spawn_rules)|render_controllers/.test(text)) {
        let doc;
        try { doc=resourceJson(text); } catch { /* The ordinary importer reports the file and parser error. */ }
        if (doc?.[root] || doc?.[client]) {
          const owner=animationOwner(doc,doc[root]?'bp':'rp');
          if (owner) owners.push({animationOwner:owner,animationRefs:owner.animations});
        }
        if (doc?.[root] || doc?.[spawn]) { entities.push(file); continue; }
        if (doc?.[client]) {
          clients.push(file);
          const map=doc[client]?.description?.textures;
          if (object(map)) for (const name of Object.values(map)) {
            if (typeof name==='string' && name.startsWith('textures/')) {
              if (/\.(png|tga)$/i.test(name)) textures.add(name);
              else {textures.add(name+'.png');textures.add(name+'.tga');}
            }
          }
          continue;
        }
        if (doc?.render_controllers) { sidecars.push(file); continue; }
      }
    }
    assets.push(file);
  }
  if (entities.length) entities.push(...clients);
  else sidecars.push(...clients);
  return {entities,sidecars,assets,textures,owners,models};
}

function assetFormat(name: string) {
  if (/\.(png|tga|jpe?g|webp)$/i.test(name)) return 'texture';
  if (/\.(ogg|wav)$/i.test(name)) return 'audio';
  if (/\.json$/i.test(name)) return 'json';
}

// Only the unsupported suffix is known without inspecting the file. Leave
// empty and oversized files to the normal size check, which takes priority.
export function unsupportedDrop(file: File) {
  return file.size > 0 && file.size <= maxAssetBytes && !assetFormat(file.name);
}

type ImportOwner = MotionOwner & Partial<Pick<Entry,'clientModel'|'kind'|'path'>>;
export async function inspectFile(file: File, explicit?: Asset, owners:ImportOwner[]=[], textures=new Set<string>()): Promise<Source> {
  if (!file.size || file.size > maxAssetBytes) throw failure('assets.fileLimit');
  let kind: Asset;
  let needsPack=false, nativeTexture=false;
  let choices: string[] = [];
  let folder = '';
  const native=window.desktop.nativeAssetPath(file);
  const [pack,dir,...parts]=native.split('/');
  const side=pack ? /^(bp|behavior_pack)$/i.test(pack) ? 'bp' : 'rp' : undefined;
  let stem=normalizeStem(file.name);
  const format = assetFormat(file.name);
  if (format === 'texture') {
    kind = 'texture';
    folder = 'items';
  } else if (format === 'audio') {
    kind = 'audio';
  } else if (format === 'json') {
    const value = resourceJson(await file.text());
    if (Array.isArray(value?.['minecraft:geometry']) || (object(value)&&Object.keys(value).some(key=>key.startsWith('geometry.')))) {
      kind = 'model';
      folder = 'entity';
      choices = geometryIds(value);
    } else if (object(value) && ('animation_controllers' in value || 'animations' in value)) {
      ({kind,choices,needsPack}=classifyMotion(value,isMotion(explicit)?explicit:undefined,side,owners));
    } else throw failure('assets.geometry');
  } else throw failure('assets.supported');
  if (plugin(kind).directory===dir) {
    if (!parts.slice(0,-1).every(validStem)) throw failure('errors.assetName');
    folder=parts.slice(0,-1).join('/');
  }
  if (kind==='texture' && /\.(png|tga)$/i.test(file.name)) {
    const matches=[...textures].filter(path=>path.split('/').at(-1)===file.name);
    // A client definition can be imported in a previous operation. Fill only
    // unresolved native references. Never infer a link from a geometry stem.
    if (!matches.length && dir!=='textures') {
      const missing = new Set<string>();
      const present = new Set<string>();
      for (const owner of owners) {
        const ref = owner.clientModel?.texture;
        if (!owner.issue && ref?.startsWith('textures/')) {
          const path = /\.(png|tga)$/i.test(ref)?ref:ref+file.name.slice(-4);
          if (path.split('/').at(-1)===file.name) missing.add(path);
        }
        if (owner.kind==='texture' && owner.path) present.add(owner.path.replace(/^[^/]+\/(?=textures\/)/,''));
      }
      for (const path of missing) if (!['.png','.tga'].some(ext=>present.has(path.slice(0,-4)+ext))) matches.push(path);
    }
    if (dir==='textures') nativeTexture=true;
    else if (matches.length>1) throw failure('assets.pathConflict',{path:matches.join(', ')});
    else if (matches.length===1) {
      folder=matches[0].split('/').slice(1,-1).join('/');
      nativeTexture=true;
    }
    if (nativeTexture) stem=fileStem(file.name);
  }
  return { file, stem, choices, needsPack, nativeTexture, options: { kind, folder,
    ...(kind === 'texture' ? textureDefaults : {}),
    preview: choices.length > 1 ? choices[0] : undefined, loop: kind === 'audio' ? false : undefined } };
}

async function convert(bitmap: ImageBitmap, size: Dimensions, algorithm: Algorithm) {
  const worker = new TextureWorker();
  try {
    return await new Promise<Blob>((resolve, reject) => {
      worker.onmessage = ({ data }) => data.error ? reject(typeof data.error === 'string' ? new Error(data.error) : new EditorError(data.error)) : resolve(data.png);
      worker.onerror = event => reject(new Error(event.message));
      worker.postMessage({ bitmap, ...size, algorithm }, [bitmap]);
    });
  } finally { worker.terminate(); }
}

export async function prepare(source: Source, importsHash: string | null, replace?: AssetInput['replace']): Promise<AssetInput> {
  const { file, stem, options } = source;
  assetPath(options, stem, file.name);
  let output: Blob = file;
  let originalSize: Dimensions | undefined;
  if (options.kind === 'texture' && /\.tga$/i.test(file.name)) {
    if ((options.scale ?? 1)!==1) throw failure('errors.mismatch');
    const {width,height}=readTga(new Uint8Array(await file.arrayBuffer()));
    originalSize={width,height};
  } else if (options.kind === 'texture') {
    const { scale = textureDefaults.scale, algorithm = textureDefaults.algorithm } = options;
    const mode = replace?.hash === null ? 'stored' : 'import';
    const png = /\.png$/i.test(file.name);
    // Reject oversized PNGs from their IHDR before allocating a decoded bitmap.
    if (png) textureOutput(pngSize(new Uint8Array(await file.slice(0, 33).arrayBuffer())), scale, algorithm, mode);
    const bitmap = await createImageBitmap(file);
    try {
      originalSize = { width: bitmap.width, height: bitmap.height };
      const size = textureOutput(originalSize, scale, algorithm, mode);
      if (scale !== 1 || !png) output = await convert(bitmap, size, algorithm);
    } finally { bitmap.close(); }
  }
  return {
    name: file.name, options: { ...options }, stem, importsHash, replace, originalSize,
    data: base64(await asUrl(output)),
    original: !replace && output !== file ? base64(await asUrl(file)) : undefined,
  };
}
