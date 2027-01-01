import { PNG } from 'pngjs';
import { maxProjectEntries, nativePart } from '../../files';
import { ProjectError, type JsonObject } from '../../kernel';
import { maxAssetBytes, pngSize, validDimensions } from '../../texture';

export interface Settings { name: string; namespace: string; version: string }
export interface NewAddon extends Settings {
  items?: readonly {
    key: string; name: string; icon: string; maxStackSize?: number;
    translations?: Readonly<Record<string, string>>;
  }[];
  textures?: readonly { key: string; path: string; png: Uint8Array; name?: string }[];
}
export type Path = (string | number)[];

export const projectPath = 'extensions/bedrock/project.json';
export const extensionPath = (id: string) => 'extensions/bedrock/' + id + '.json';
export const atlasPath = 'RP/textures/item_texture.json';
export const ownershipPath = 'lattice/texture-bindings.json';
export const languagesPath = 'RP/texts/languages.json';
export const itemPath = /^BP\/items\/.+\.json$/;
export const pngPath = /^RP\/textures\/.+\.png$/;
export const translationPath = /^RP\/texts\/([a-z]{2,3}_[A-Z]{2})\.lang$/;
export const manifestPaths = ['BP/manifest.json', 'RP/manifest.json'];
export const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

export function ensure(value: unknown, code: string, path?: string): asserts value {
  if (!value) throw new ProjectError('bedrock.' + code, path);
}

export function textOf(bytes: Uint8Array) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

export function checkPng(bytes: Uint8Array, path: string) {
  ensure(bytes.length <= maxAssetBytes && validDimensions(pngSize(bytes)), 'png', path);
  const png = Buffer.from(bytes);
  for (let pos = 33; pos < png.length; pos += png.readUInt32BE(pos) + 12) {
    ensure(pos + 12 <= png.length && png.toString('ascii', pos + 4, pos + 8) !== 'IHDR', 'png', path);
  }
  return PNG.sync.read(png, { checkCRC: true });
}

// Native quotas apply to logical output including implicit directories, independently of storage.
export function inventory() {
  const entries = new Map<string, string>();
  let total = 0;
  return (path: string, size: number) => {
    const parts = path.split('/');
    ensure(parts.length > 1 && parts.length <= 64 && parts.every(nativePart) &&
      (itemPath.test(path) || pngPath.test(path) || path === atlasPath || manifestPaths.includes(path) ||
       translationPath.test(path) || path === languagesPath || /^(?:BP|RP)\/pack_icon\.png$/.test(path)), 'path', path);
    let current = '';
    parts.forEach((part, index) => {
      current += part;
      const key = current.normalize('NFC').toLowerCase();
      const folder = index < parts.length - 1;
      ensure(!entries.has(key) || (folder && entries.get(key) === current + '/'), 'duplicate', path);
      if (folder) current += '/';
      entries.set(key, current);
      ensure(entries.size <= maxProjectEntries, 'count');
    });
    total += size;
    ensure(size <= (path.endsWith('.png') ? maxAssetBytes : 4 * 1024 * 1024) &&
      total <= 128 * 1024 * 1024, 'size', path);
  };
}
