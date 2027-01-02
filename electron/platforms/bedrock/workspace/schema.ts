import type { ProjectInfo } from '../../../api';
import type { JsonValue, ResourceRecord } from '../../../kernel';
import { isObject, ensure, isUuid, type Path } from '../schema';
import type { Facts } from '../references/graph';

export const metadata = 'lattice/project.json';
export const imports = 'lattice/imports.json';
export interface Member {
  id: string; root: string;
  role: 'behavior' | 'resource' | 'world' | 'loose';
  parent?: string;
}
export type Field =
  | { field: 'key' }
  | { field: 'import'; setting: 'scale' | 'algorithm' | 'loop' | 'output' | 'sourceHash' }
  | { field: 'property'; property: Path }
  | { field: 'reference'; role: string; form: 'key' | 'atlasKey' | 'texturePath' | 'path'; via?: string }
  | { field: 'literal'; registry: string; state: 'external' | 'missing' | 'ambiguous' | 'dynamic' };

export type Slot = Field & { owner: string; at: Path; position: 'key' | 'value'; token: string };
export type Point = { owner: string; at: Path; position: 'key' | 'value'; binding: Field };
export interface Definition {
  id: string; registry: string; key: string; at: Path;
}
export interface FileIdentity {
  id: string; path: string; member: string; subpack?: string;
  definitions?: Definition[];
  links?: { id: string; role: string }[];
}
export type JsonFile = FileIdentity & { codec: 'json'; parts: string[]; slots: Slot[] };
export type LangSlot={row:string;key:string;occurrence:number};
export type LangFile=FileIdentity & {codec:'lang';locale:string;parts:string[];slots:LangSlot[]};
export interface NativeLocaleBinding {row:string;member:string;subpack?:string;key:string;occurrence:number}
export interface NativeLocalization {version:1;table:string;bindings:NativeLocaleBinding[]}
export type File = JsonFile | LangFile | (FileIdentity & { codec: 'source'; asset: string });
export interface Layout {
  generatedPacks?:boolean;
  version: 1; type: string; layout: 'workspace'; members: Member[]; directories: string[];
  owners: string[];
  files: File[];
  localization:NativeLocalization;
  defaults: Pick<ProjectInfo, 'kind' | 'type' | 'platform' | 'experiments' | 'image'> & { namespace?: boolean };
}
export interface Location { id: string; owner: string; member: string }
export interface Document {
  file: FileIdentity; path: string; record: ResourceRecord; asset: boolean;
  content: Uint8Array; data?: JsonValue; text?: string;
  facts?: Facts; points: Point[]; children: ResourceRecord[]; lang?:LangFile;
}
export interface Row {
  path: string; file: File; owner: string; record: ResourceRecord;
}
export function checkLayout(value: unknown): asserts value is Layout {
  ensure(isObject(value) && value.version === 1 && value.layout === 'workspace' &&
    Array.isArray(value.owners) && value.owners.every(isUuid) && new Set(value.owners).size === value.owners.length &&
    Array.isArray(value.members) && Array.isArray(value.files) && !value.files.length &&
    Array.isArray(value.directories) && value.directories.every(dir => typeof dir === 'string') &&
    isObject(value.defaults) && typeof value.defaults.kind === 'string' &&
    typeof value.defaults.type === 'string', 'layout');
  ensure(isObject(value.localization)&&value.localization.version===1&&isUuid(value.localization.table)&&
    Array.isArray(value.localization.bindings)&&value.localization.bindings.every(b=>isObject(b)&&isUuid(b.row)&&
      isUuid(b.member)&&(b.subpack===undefined||typeof b.subpack==='string'&&!!b.subpack&&!b.subpack.includes('/'))&&typeof b.key==='string'&&Number.isSafeInteger(b.occurrence)&&Number(b.occurrence)>=0),'localizationFormat');
  const roots = new Set<string>();
  for (const member of value.members) {
    ensure(isObject(member) && isUuid(member.id) && typeof member.root === 'string' &&
      (member.root === '' || member.root.endsWith('/')) && !roots.has(member.root) &&
      typeof member.role === 'string' && ['loose', 'world', 'behavior', 'resource'].includes(member.role), 'member');
    roots.add(member.root);
  }
}
export function checkFile(value: unknown): asserts value is File {
  ensure(isObject(value) && isUuid(value.id) && typeof value.path === 'string' && isUuid(value.member) &&
    (value.subpack === undefined || (typeof value.subpack === 'string' && !!value.subpack && !value.subpack.includes('/'))) &&
    (value.codec === 'source' && isUuid(value.asset) || (value.codec === 'json'||value.codec==='lang'&&isUuid(value.locale)) &&
      Array.isArray(value.parts) && value.parts.every(p => typeof p === 'string') && Array.isArray(value.slots) &&
      value.slots.length + 1 === value.parts.length), 'file');
  if (value.definitions !== undefined) {
    ensure(Array.isArray(value.definitions), 'definition');
    for (const def of value.definitions) ensure(isObject(def) && isUuid(def.id) &&
      typeof def.key === 'string' && typeof def.registry === 'string' && Array.isArray(def.at), 'definition');
  }
  if (value.links !== undefined) ensure(Array.isArray(value.links) &&
    value.links.every(link => isObject(link) && isUuid(link.id) && typeof link.role === 'string'), 'links');
}

export function read(root: unknown, path: Path): unknown {
  let data = root;
  for (const key of path) {
    if (!data || typeof data !== 'object' || !Object.hasOwn(data, key)) return;
    data = Reflect.get(data, key);
  }
  return data;
}
export const prefix = (path: Path, parent: Path) => parent.every((key, i) => path[i] === key);
export const pointKey = (path: Path, key = false) => JSON.stringify([key, path]);
export const suffix = (path: string) => /\.(\w{1,32})$/.exec(path)?.[1] ?? 'bin';
export const nativeName = (file: FileIdentity) =>
  (file.subpack ? 'subpacks/' + file.subpack + '/' : '') + file.path;
