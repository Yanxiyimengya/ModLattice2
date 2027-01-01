import { isDeepStrictEqual } from 'node:util';
import { patchRecord, type JsonValue, type ProjectEdit, type ProjectSnapshot, type ResourceRecord } from '../../../kernel';
import { extensionPath, isObject, type Path } from '../schema';
import { pointKey, read, type File, type Row, type Slot } from './schema';

function merge(before: JsonValue | undefined, next: JsonValue): JsonValue {
  if (Array.isArray(before) && Array.isArray(next)) {
    const result = before.slice();
    next.forEach((entry, i) => { result[i] = merge(before[i], entry); });
    return result;
  }
  if (isObject(before) && isObject(next)) {
    return { ...before, ...Object.fromEntries(Object.entries(next).map(([key, value]) =>
      [key, merge(Object.hasOwn(before, key) ? before[key] : undefined, value)])) };
  }
  return next;
}

function removeOwned(root: object, path: Path) {
  const last = path.at(-1);
  const parent = read(root, path.slice(0, -1));
  if (last === undefined || !parent || typeof parent !== 'object' || !Object.hasOwn(parent, last)) return;
  if (Array.isArray(parent) && typeof last === 'number') parent[last] = null;
  else Reflect.deleteProperty(parent, last);
}

// Neutral properties, extra edges and plugin metadata survive every Bedrock write.
// A slot can retire only the exact property it previously promoted.
export function addRecord(edits: ProjectEdit[], base: ProjectSnapshot | undefined,
  record: ResourceRecord, asset: boolean, previous: Row | undefined, roles?: ReadonlyMap<string, string>,
  retire?:string) {
  const prior = base?.content.get(record.id) ?? base?.assets.get(record.id);
  if (prior) {
    const existing = structuredClone(prior.properties);
    if (previous?.file.codec === 'json') for (const slot of previous.file.slots) {
      if (slot.field === 'property' && slot.owner === record.id && read(record.properties, slot.property) === undefined) {
        removeOwned(existing, slot.property);
      }
    }
    const properties = merge(existing, record.properties);
    if (isObject(properties)) record.properties = properties;
    const pending = new Map(record.references.map(edge => [edge.role, edge]));
    const owned = new Set(previous?.file.links?.filter(link => link.id === record.id).map(link => link.role));
    if(retire)owned.add(retire);
    record.references = prior.references.flatMap(edge => {
      const role = roles?.get(edge.role) ?? edge.role;
      const match = pending.get(role);
      if (!match) return owned.has(edge.role) ? [] : [edge];
      pending.delete(role);
      return edge.target === match.target && edge.role === role ? [edge] : [{ ...edge, role, target: match.target }];
    });
    record.references.push(...pending.values());
    record.name = prior.name;
    if (prior.import && record.import) record.import = { ...prior.import, ...record.import };
  }
  const value = { ...prior, ...record };
  if (previous?.file.definitions?.some(d => d.id === record.id) && !record.key) delete value.key;
  if (!record.source && prior?.source && previous?.file.codec === 'source' && previous.file.asset === record.id) {
    delete value.source;
    edits.push({ path: prior.source, remove: true });
  }
  if (prior && isDeepStrictEqual(prior, value)) return;
  const collection = prior ? base?.assets.has(record.id) : asset;
  edits.push({ path: (collection ? 'assets/' : 'content/') + record.id + '.json', value });
}

function slotKey(slot: Slot) {
  const name = slot.field === 'key' ? 'declaration' :
    slot.field === 'property' ? 'property:' + pointKey(slot.property) :
    slot.field === 'import' ? 'import:' + slot.setting : pointKey(slot.at, slot.position === 'key');
  return slot.owner + '/' + name;
}

// Match stable child IDs before patching their changed offsets. Passing old
// row objects in the new order keeps unknown lexical payloads (e.g. int64)
// attached to the same child across permutations and insertions.
export function fileEdit(base: ProjectSnapshot | undefined, path: string, previous: File | undefined, next: File,
  roles?: ReadonlyMap<string, string>): ProjectEdit {
  const old = base?.extensions.get(path);
  const value = { ...old, version: 1, files: [next] };
  if (!old || !previous) return { path, value };
  let moved = false;
  function align<T>(before: T[], after: T[], key: (entry: T) => string, merge: (a: T, b: T) => T) {
    const byId = new Map(before.map(entry => [key(entry), entry]));
    return after.map((entry, i) => {
      const prior = byId.get(key(entry));
      if (prior === undefined) return entry;
      if (prior !== before[i]) moved = true;
      after[i] = merge(prior, entry);
      return prior;
    });
  }
  const { definitions, links, subpack, ...identity } = previous;
  const extras = Object.fromEntries(Object.entries(identity).filter(([key]) =>
    !['id', 'member', 'path', 'parts', 'slots', 'codec', 'asset', 'locale'].includes(key)));
  const ordered = { ...next };
  if (next.definitions) ordered.definitions = align(definitions ?? [], next.definitions,
    def => def.id, (old, def) => ({ ...old, ...def }));
  if (next.links) ordered.links = align(links ?? [], next.links,
    link => link.id + '/' + (roles?.get(link.role) ?? link.role), (old, link) => ({ ...old, ...link }));
  if (previous.codec === 'json' && next.codec === 'json' && ordered.codec === 'json') {
    ordered.slots = align(previous.slots, next.slots, slotKey, (prior, slot) => {
      const custom = Object.fromEntries(Object.entries(prior).filter(([key]) =>
        !['owner', 'at', 'position', 'field', 'property', 'registry', 'state', 'token', 'role', 'form', 'via'].includes(key)));
      return { ...custom, ...slot };
    });
  }
  if(previous.codec==='lang'&&next.codec==='lang'&&ordered.codec==='lang') {
    ordered.slots=align(previous.slots,next.slots,slot=>JSON.stringify([slot.key,slot.occurrence]),
      (prior,slot)=>({...prior,...slot}));
  }
  value.files[0] = { ...extras, ...next };
  if (!moved) return { path, value };
  const intermediate = patchRecord(base?.text.get(path), { ...old, files: [{ ...extras, ...ordered }] }, old);
  return { path, text: patchRecord(intermediate, value) };
}

export function removeRecords(base: ProjectSnapshot, owners: Map<string, Row>, retained: Set<string>, edits: ProjectEdit[],
    removedFiles: ReadonlySet<string>) {
  const extensions = new Map<string,string[]>();
  for (const path of base.extensions.keys()) {
    if (path.startsWith('extensions/bedrock/')) continue;
    const id = path.split('/').at(-1)!.slice(0, -5);
    const group = extensions.get(id) ?? [];
    group.push(path);
    extensions.set(id,group);
  }
  for (const [id, location] of owners) {
    if (retained.has(id)) continue;
    if (location.owner === id) edits.push({ path: extensionPath(id), remove: true });
    // A definition edit may leave other platform data intact. Removing the
    // owning file retires its UUID and all of its loader overrides together.
    const extra = extensions.get(id);
    if (extra && !removedFiles.has(location.path)) continue;
    for (const path of extra ?? []) edits.push({path,remove:true});
    const prior = base.assets.get(id) ?? base.content.get(id);
    if (prior?.source) edits.push({ path: prior.source, remove: true });
    edits.push({ path: (base.assets.has(id) ? 'assets/' : 'content/') + id + '.json', remove: true });
  }
}
