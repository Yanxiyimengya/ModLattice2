import {
  currentFormat, ProjectError, type Manifest, type ResourceRecord, type BuildProfile, type JsonObject,
  type ProjectSnapshot, type KernelHost, type ProjectEdit,
} from './types';
import { parseRecord, patchRecord, object } from './json';
import { limits, projectPath, uuidPattern, validId, validatePaths, validateSize } from './paths';
import { View } from './view';

function label(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !value.includes('\0');
}

function checkManifest(row: JsonObject, path: string): asserts row is JsonObject & Manifest {
  if (row.format !== 'modlattice' || row.formatVersion !== currentFormat) throw new ProjectError('unsupported-format', path);
  if (typeof row.id !== 'string' || !uuidPattern.test(row.id) || !label(row.name)
    || !label(row.namespace) || !validId(row.defaultProfile)) throw new ProjectError('invalid-manifest', path);
}

function checkProfile(row: JsonObject, path: string, id: string): asserts row is JsonObject & BuildProfile {
  const loader = row.loader;
  if (id !== row.id || !validId(row.platform) || !label(row.version) || !object(row.options)
    || (row.mode !== 'debug' && row.mode !== 'release')
    || (loader !== undefined && (!object(loader) || !validId(loader.id) || !label(loader.version)))) {
    throw new ProjectError('invalid-profile', path);
  }
}

function checkRecord(row: JsonObject, path: string, id: string): asserts row is JsonObject & ResourceRecord {
  if (row.id !== id || !label(row.kind) || typeof row.name !== 'string'
    || (row.key !== undefined && typeof row.key !== 'string')
    || (row.import !== undefined && !object(row.import))
    || !object(row.properties) || !Array.isArray(row.references)) throw new ProjectError('invalid-record', path);
  const roles = new Set<string>();
  for (const edge of row.references) {
    if (!object(edge) || !label(edge.role) || typeof edge.target !== 'string'
      || !uuidPattern.test(edge.target) || roles.has(edge.role)) throw new ProjectError('invalid-reference', path);
    roles.add(edge.role);
  }
  if (row.source !== undefined) {
    if (typeof row.source !== 'string') throw new ProjectError('invalid-source', path);
    const address = projectPath(row.source);
    if (address.type !== 'sources' || address.id !== id) throw new ProjectError('source-owner', path);
  }
}

// This representation stays private to the store. The public snapshot has no
// mutating methods or direct access to owned arrays.
export interface State {
  snapshot: ProjectSnapshot;
  files: ReadonlyMap<string, Uint8Array>;
  records: ReadonlyMap<string, JsonObject>;
}

export function stateFrom(host: KernelHost, files: ReadonlyMap<string, Uint8Array>, previous?: State): State {
  validatePaths(files.keys());
  let manifest: Manifest | undefined, size = 0;
  const content = new Map<string, ResourceRecord>(), assets = new Map<string, ResourceRecord>();
  const profiles = new Map<string, BuildProfile>(), extensions = new Map<string, JsonObject>();
  const sources = new Map<string, Uint8Array>(), records = new Map<string, JsonObject>();
  const text = new Map<string, string>(), hashes = new Map<string, string>();
  const record = (id: string) => content.get(id) ?? assets.get(id);

  for (const [path, data] of files) {
    const address = projectPath(path);
    validateSize(path, data.byteLength);
    size += data.byteLength;
    if (size > limits.total) throw new ProjectError('project-limit');
    const same = previous?.files.get(path) === data;
    const hash = same ? previous.snapshot.hashes.get(path)! : host.digest(data);
    hashes.set(path, hash);
    if (address.type === 'sources') {
      sources.set(path, data);
      continue;
    }
    const reuse = previous?.snapshot.hashes.get(path) === hash;
    const source = reuse ? previous.snapshot.text.get(path)! : host.decode(data);
    const row = reuse ? previous.records.get(path)! : parseRecord(source, path);
    records.set(path, row);
    text.set(path, source);
    switch (address.type) {
      case 'manifest':
        checkManifest(row, path);
        manifest = row;
        break;
      case 'content': case 'assets':
        checkRecord(row, path, address.id);
        if (record(row.id)) throw new ProjectError('duplicate-id', path);
        (address.type === 'assets' ? assets : content).set(row.id, row);
        break;
      case 'profiles':
        checkProfile(row, path, address.id);
        profiles.set(row.id, row);
        break;
      case 'extensions': extensions.set(path, row); break;
    }
  }
  if (!manifest) throw new ProjectError('missing-manifest');
  if (record(manifest.id)) throw new ProjectError('duplicate-id', 'modlattice.json');
  if (!profiles.has(manifest.defaultProfile)) throw new ProjectError('missing-default-profile');
  if (previous && previous.snapshot.manifest.id !== manifest.id) throw new ProjectError('project-identity');
  for (const collection of [content, assets]) {
    for (const row of collection.values()) {
      if (row.source && !sources.has(row.source)) throw new ProjectError('missing-source', row.source);
      for (const ref of row.references) if (!record(ref.target)) throw new ProjectError('missing-target', row.id);
    }
  }
  for (const path of sources.keys()) {
    const address = projectPath(path);
    if (address.type !== 'sources' || record(address.id)?.source !== path) throw new ProjectError('orphan-source', path);
  }
  for (const path of extensions.keys()) {
    const address = projectPath(path);
    if (address.type === 'extensions' && address.id !== 'project' && !record(address.id))
      throw new ProjectError('orphan-extension', path);
  }
  const snapshot: ProjectSnapshot = Object.freeze({
    revision: (previous?.snapshot.revision ?? 0) + 1,
    manifest, content: new View(content), assets: new View(assets), profiles: new View(profiles),
    sources: new View(sources, value => new Uint8Array(value)), extensions: new View(extensions),
    text: new View(text), hashes: new View(hashes),
  });
  return { files, records, snapshot };
}

// Normalize all edits before the first await. A caller may immediately reuse
// the objects or mutate the byte buffers it supplied.
interface Editable {
  files: State['files'];
  records: State['records'];
  snapshot: Pick<ProjectSnapshot,'text'|'hashes'>;
}
export function applyEdits(host: KernelHost, edits: readonly ProjectEdit[], base?: Editable) {
  const files = new Map(base?.files);
  const touched = new Set<string>();
  let changed = false;
  for (const edit of edits) {
    const path = edit.path;
    const address = projectPath(path);
    if (touched.has(path)) throw new ProjectError('duplicate-edit', path);
    touched.add(path);
    if (['remove', 'value', 'bytes', 'text'].filter(key => Object.hasOwn(edit, key)).length !== 1)
      throw new ProjectError('ambiguous-edit', path);
    if ('remove' in edit) {
      if (edit.remove !== true || !files.delete(path)) throw new ProjectError('missing-file', path);
      changed = true;
      continue;
    }
    let bytes: Uint8Array;
    if ('bytes' in edit) {
      if (address.type !== 'sources' || !(edit.bytes instanceof Uint8Array)) throw new ProjectError('invalid-bytes', path);
      validateSize(path, edit.bytes.byteLength);
      bytes = new Uint8Array(edit.bytes);
    } else {
      if (address.type === 'sources') throw new ProjectError('invalid-record', path);
      const source = 'text' in edit ? edit.text : patchRecord(base?.snapshot.text.get(path), edit.value, base?.records.get(path));
      if (typeof source !== 'string') throw new ProjectError('invalid-text', path);
      bytes = host.encode(source);
      if (host.decode(bytes) !== source) throw new ProjectError('invalid-unicode', path);
    }
    if (base?.snapshot.hashes.get(path) === host.digest(bytes)) continue;
    changed = true;
    files.set(path, bytes);
  }
  return base && !changed ? base.files : files;
}

export function prepare(host: KernelHost, edits: readonly ProjectEdit[], base?: State): State {
  const files = applyEdits(host,edits,base);
  return files === base?.files ? base : stateFrom(host, files, base);
}
