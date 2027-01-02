import {generatedUUID} from '../identity';
import { parseTree, type Node } from 'jsonc-parser';
import { documentJson,pretty } from '../bedrock';
import { digest } from '../../../hosts/node';
import { texture } from './images';
import { artwork } from './artwork';
import { effectiveName, localeSlots } from './locale';
import {validateLocalization,renderLanguage} from './localized';
import { KeyReference, requireSource } from './conflict';
import { stackParts } from '../compatibility/stackEvidence';
import { properties } from './properties';
import { readShared, readSharedPath, type ResourceRecord, type ProjectSnapshot } from '../../../kernel';
import { ensure, isObject, isUuid, type Path } from '../schema';
import { checkFile, checkLayout, pointKey, read, type Document, type File,
  type JsonFile, type Point, type Row, type Slot } from './schema';
import { extensionPath, projectPath } from '../schema';

function split(file: JsonFile, text: string, points: Point[]) {
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const tree = parseTree(text.slice(bom));
  ensure(tree, 'json', file.path);
  const index = new Map<string, Point>();
  for (const p of points) {
    const key = pointKey(p.at, p.position === 'key');
    ensure(!index.has(key), 'overlap', file.path);
    index.set(key, p);
  }
  let offset = 0;
  function visit(node: Node, at: Path, key = false) {
    const name = pointKey(at, key);
    const point = index.get(name);
    if (point) {
      const start = node.offset + bom;
      ensure(start >= offset && !['array', 'object'].includes(node.type), 'overlap', file.path);
      file.parts.push(text.slice(offset, start));
      offset = start + node.length;
      file.slots.push({ owner: point.owner, at, position: point.position, token: text.slice(start, offset), ...point.binding });
      index.delete(name);
    } else if (node.type === 'object') {
      for (const prop of node.children ?? []) {
        const [k, v] = prop.children!;
        const next = [...at, String(k.value)];
        visit(k, next, true);
        visit(v, next);
      }
    } else if (node.type === 'array') node.children?.forEach((part, i) => visit(part, [...at, i]));
  }
  visit(tree, []);
  ensure(!index.size, 'missingSlot', file.path);
  file.parts.push(text.slice(offset));
}

export function encode(doc: Document): File {
  if(doc.lang)return doc.lang;
  if (!doc.text || !doc.points.length) {
    return { ...doc.file, codec: 'source', asset: doc.record.id };
  }
  const file: JsonFile = { ...doc.file, codec: 'json', parts: [], slots: [] };
  split(file, doc.text, doc.points);
  return file;
}

// Managed registries are maps, never editable source documents. Recreate an
// internal view for graph queries and the same derived file for publication.
export const registryPaths={icons:'textures/item_texture.json',terrain:'textures/terrain_texture.json',locales:'texts/languages.json'};
export function registryOf(doc:Document){
  const entry=Object.entries(registryPaths).find(([,name])=>name===doc.file.path);
  if(!entry)return;
  const [kind]=entry,{path,...identity}=doc.file;
  const data=doc.data;
  if(kind==='locales'){
    ensure(Array.isArray(data)&&data.every(v=>typeof v==='string'),'registry',path);
    return {kind,...identity,entries:data,points:doc.points};
  }
  ensure(isObject(data)&&isObject(data.texture_data),'registry',path);
  const {texture_data,texture_name,resource_pack_name,...options}=data;
  ensure(texture_name==='atlas.'+(kind==='icons'?'items':'terrain'),'registry',path);
  return {kind,...identity,name:resource_pack_name,options,entries:Object.entries(texture_data),points:doc.points};
}

function registryFile(input:unknown):JsonFile{
  ensure(isObject(input)&&typeof input.kind==='string'&&Object.hasOwn(registryPaths,input.kind)&&
    Array.isArray(input.entries)&&Array.isArray(input.points),'registry');
  const {kind,name,options,entries,points,...identity}=input;
  const path=registryPaths[kind as keyof typeof registryPaths];
  ensure(kind==='locales'?entries.every(v=>typeof v==='string'):entries.every(v=>Array.isArray(v)&&v.length===2&&typeof v[0]==='string'),'registry');
  ensure(points.every(p=>isObject(p)&&Array.isArray(p.at)&&isObject(p.binding)),'registry');
  const data=kind==='locales'?entries:{resource_pack_name:name,texture_name:kind==='icons'?'atlas.items':'atlas.terrain',
    ...isObject(options)?options:{},texture_data:Object.fromEntries(entries as [string,unknown][])};
  const file={...identity,path,codec:'json',parts:[],slots:[]} as unknown as JsonFile;
  split(file,pretty(data),points as unknown as Point[]);
  return file;
}

function checkSlots(row: Row, file: JsonFile, projectId: string) {
  const points: Point[] = [];
  let original = file.parts[0];
  for (const [i, slot] of file.slots.entries()) {
    ensure(slot && isUuid(slot.owner) && Array.isArray(slot.at) && slot.at.length &&
      (slot.position === 'key' || slot.position === 'value') && typeof slot.token === 'string' &&
      (slot.field === 'key' || slot.field === 'literal' && typeof slot.registry === 'string' &&
        ['missing', 'ambiguous', 'external', 'dynamic'].includes(slot.state) || slot.field === 'import' &&
        ['scale', 'algorithm', 'loop', 'sourceHash', 'output'].includes(slot.setting) ||
      slot.field === 'property' && Array.isArray(slot.property) && slot.property.length ||
      slot.field === 'reference' && typeof slot.role === 'string' &&
        ['key', 'atlasKey', 'texturePath', 'path'].includes(slot.form)), 'slot', file.path);
    original += slot.token + file.parts[i + 1];
    const { owner, at, position, token, ...binding } = slot;
    points.push({ owner, at, position, binding });
  }
  const data: unknown = documentJson(file.path, original);
  const copy: JsonFile = { ...file, slots: [], parts: [] };
  split(copy, original, points);
  ensure(copy.parts.every((p, i) => p === file.parts[i]) &&
    copy.slots.every((s, i) => s.token === file.slots[i].token &&
      pointKey(s.at, s.position === 'key') === pointKey(file.slots[i].at, file.slots[i].position === 'key')),
  'partition', file.path);
  for (const def of file.definitions ?? []) ensure(file.slots.some(slot =>
    slot.owner === def.id && slot.field === 'key' && pointKey(slot.at) === pointKey(def.at)), 'definition', file.path);
  for (const slot of file.slots) if (slot.field === 'reference') {
    ensure(file.links?.some(edge => edge.id === slot.owner && edge.role === slot.role), 'reference', row.path);
  }
  // Re-derive semantic fields from the lexical input. Removing a slot or
  // relabelling it as a literal cannot detach an editable property.
  const expected: Point[] = [];
  const children = (file.definitions ?? []).map(def => ({ id: def.id, properties: {} }));
  properties({ points: expected, record: { id: row.owner, kind: row.record.kind, properties: {} }, children,
    path: row.path, file, data }, projectId);
  const slots = new Map(file.slots.filter(s => s.field === 'property').map(s => [pointKey(s.at), s]));
  ensure(slots.size === expected.length && expected.every(p => {
    const slot = slots.get(pointKey(p.at));
    return slot?.field === 'property' && p.binding.field === 'property' && slot.owner === p.owner &&
      slot.position === p.position && pointKey(slot.property) === pointKey(p.binding.property);
  }), 'property', row.path);
}

export function rows(snapshot: ProjectSnapshot) {
  const saved = snapshot.extensions.get(projectPath);
  checkLayout(saved);
  // Only the adapter knows where to stage logical content. No pack roots in the project.
  const layout=saved.generatedPacks?{...saved,members:[...saved.members,
    ...(['behavior','resource'] as const).filter(role=>saved.type==='addon'||role===saved.type)
      .map(role=>({id:generatedUUID(role,snapshot.manifest.id),role,root:role==='behavior'?'BP/':'RP/'} as import('./schema').Member))
  ]}:saved;
  const localization=validateLocalization(snapshot,layout);
  const ids = new Set([snapshot.manifest.id, ...snapshot.content.keys(), ...snapshot.assets.keys()]);
  const claim = (id: string) => {
    ensure(!ids.has(id), 'identity', id);
    ids.add(id);
  };
  const members = new Map(layout.members.map(m => [m.id, m]));
  for (const m of layout.members) {
    claim(m.id);
    if (m.parent) {
      const parent = members.get(m.parent);
      ensure(parent && parent.root.length < m.root.length && m.root.startsWith(parent.root), 'parent');
    }
  }
  const files = new Map<string, Row>();
  const owners = new Map<string, Row>();
  const records = new Map([...snapshot.content, ...snapshot.assets]);
  for (const [id, record] of records) {
    const ext = snapshot.extensions.get(extensionPath(id));
    if (!ext) continue;
    const registry=layout.generatedPacks&&ext.registry;
    ensure(ext.version===1&&(registry||Array.isArray(ext.files)&&ext.files.length===1),'extension',id);
    const file:unknown=registry?registryFile(registry):(ext.files as unknown[])[0];
    checkFile(file);
    claim(file.id);
    const member = members.get(file.member);
    ensure(member, 'member', id);
    const path = effectiveName(member.root, file, record);
    if (record.kind === 'translation') requireSource(!files.has(path), 'localeConflict', path);
    ensure(!files.has(path) && !owners.has(id), 'duplicate', path);
    const row = { path, record, file, owner: id };
    files.set(path, row);
    owners.set(id, row);
    const result = artwork(row, snapshot);
    if (result) {
      requireSource(!owners.has(result.id), 'artworkOwner', path);
      owners.set(result.id, row);
    }
    for (const def of file.definitions ?? []) if (def.id !== id) {
      ensure(records.has(def.id) && !owners.has(def.id), 'definition', path);
      owners.set(def.id, row);
    }
  }
  ensure(layout.owners.length === files.size && layout.owners.every(id => owners.get(id)?.owner === id),
    'orphan');
  return { layout, files, owners, records, localization };
}

export type Index = ReturnType<typeof rows>;
const withoutSuffix = (path: string) => path.replace(/\.(png|tga|ogg|wav|json)$/i, '');

function aliases(index: Index) {
  const byTexture = new Map<string, string[]>();
  for (const row of index.files.values()) {
    if (row.file.codec !== 'json' || !/^textures\/(?:item|terrain)_texture\.json$/i.test(row.file.path)) continue;
    for (const slot of row.file.slots) {
      if (slot.field !== 'reference' || slot.form !== 'texturePath') continue;
      const ref = row.record.references.find(edge => edge.role === slot.role);
      if (!ref) continue;
      const keys = byTexture.get(ref.target) ?? [];
      keys.push(String(slot.at[1]));
      byTexture.set(ref.target, keys);
    }
  }
  return byTexture;
}

function reference(index: Index, atlas: Map<string, string[]>, record: ResourceRecord,
  slot: Extract<Slot, { field: 'reference' }>, original: string, ownerPath: string) {
  const edge = record.references.find(ref => ref.role === slot.role);
  const target = edge && index.records.get(edge.target);
  const location = target && index.owners.get(target.id);
  ensure(target && location, 'target', slot.role);
  if (slot.form === 'atlasKey') {
    const names = atlas.get(target.id) ?? [];
    if (slot.via && names.includes(slot.via)) return slot.via;
    ensure(names.length === 1, 'ambiguousIcon', slot.role);
    return names[0];
  }
  if (slot.form === 'key') {
    const def = location.file.definitions?.find(d => d.id === target.id);
    if (def && slot.via === target.key) return original;
    if (target.kind === 'item' && slot.via !== target.key) {
      // A legacy stack may carry data in a third segment. Only the identifier
      // belongs to the reference. A two-part numeric name is itself an ID.
      if (slot.role.startsWith('stack/')) {
        const { id, aux } = stackParts(original);
        if (id !== slot.via || aux === null) throw new KeyReference(ownerPath, slot.at);
        if (typeof aux === 'number' && target.key && original.startsWith(id + ':')) {
          return target.key + original.slice(id.length);
        }
      }
      if (slot.via !== original) throw new KeyReference(ownerPath, slot.at);
    }
    return target.key ?? original;
  }
  const path = location.file.path;
  const comparable = (s: string) => withoutSuffix(s.replaceAll('\\', '/').replace(/^\.\//, '')).toLowerCase();
  if (comparable(path) === comparable(original) || path.replace(/\.ts$/, '.js') === original) return original;
  return withoutSuffix(original) === original ? withoutSuffix(path) : path;
}

export function renderer(snapshot: ProjectSnapshot, index: Index) {
  const atlas = aliases(index);
  const locales = localeSlots(index);
  const materialized = new Map<Row, Uint8Array>();
  function render(row: Row): Uint8Array {
    const file = row.file;
    if(file.codec==='lang')return renderLanguage(file,index.localization,row.path,index.layout.localization);
    if (file.codec === 'source') {
      const owner = index.records.get(file.asset);
      const bytes = owner?.source && snapshot.sources.get(owner.source);
      if (file.asset !== row.owner && index.owners.get(file.asset) === row) {
        requireSource(bytes && artwork(row, snapshot)?.id === file.asset, 'artworkSource', row.path);
        return bytes;
      }
      ensure(bytes && (file.asset === row.owner ||
        row.record.references.some(r => r.role === 'original' && r.target === file.asset)), 'source', row.path);
      if (row.record.kind === 'texture' && (file.asset !== row.owner ||
          !row.record.references.some(r => r.role === 'original'))) return texture(bytes, row.record, file.path);
      return bytes;
    }
    checkSlots(row, file, snapshot.manifest.id);
    let text = file.parts[0];
    for (const [i, slot] of file.slots.entries()) {
      const original: unknown = JSON.parse(slot.token);
      let value: unknown = original;
      if (slot.owner === snapshot.manifest.id) {
        ensure(row.path === 'lattice/project.json' && slot.field === 'property', 'metadata');
        value = slot.property[0] === 'version' ? snapshot.profiles.get(snapshot.manifest.defaultProfile)?.version
          : read(snapshot.manifest, slot.property);
      } else if (slot.field === 'import') {
        const variant = index.owners.get(slot.owner);
        ensure(variant && row.path === 'lattice/imports.json' && !/^(lattice|Sources)\//.test(variant.path) &&
          row.record.references.some(ref => ref.role === 'variant/' + variant.path && ref.target === variant.owner),
        'variant', row.path);
        if (slot.setting === 'sourceHash') {
          const edge = variant.record.references.find(ref => ref.role === 'original');
          const source = edge && index.owners.get(edge.target);
          ensure(source && source.record.kind === 'original', 'original', variant.path);
          value = digest(output(source));
        } else if (slot.setting === 'output') value = digest(output(variant));
        else if (slot.setting === 'loop') value = readShared(variant.record, 'audio', 'loop');
        else value = readShared(variant.record, 'texture', slot.setting);
      } else {
        const record = index.records.get(slot.owner);
        ensure(record && index.owners.get(slot.owner) === row, 'owner', row.path);
        if (slot.field === 'key') value = record.key;
        if (slot.field === 'property') value = readSharedPath(record, slot.property);
        if (slot.field === 'reference') {
          ensure(typeof original === 'string', 'reference', row.path);
          value = reference(index, atlas, record, slot, original, row.path);
        }
      }
      value = locales.get(slot) ?? value;
      ensure(value !== undefined && typeof value === typeof original, 'type', row.path);
      text += (Object.is(value, original) ? slot.token : JSON.stringify(value)) + file.parts[i + 1];
    }
    documentJson(file.path, text);
    return Buffer.from(text);
  }
  function output(row: Row): Uint8Array {
    const saved = materialized.get(row);
    if (saved) return saved;
    const bytes = render(row);
    materialized.set(row, bytes);
    return bytes;
  }
  return output;
}
