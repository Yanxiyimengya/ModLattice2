import type { ResourceRecord } from '../../../kernel';
import { uuid } from '../../../hosts/node';
import { identity, type Definition as NativeDefinition, type Use } from '../references/graph';
import { pointKey, read, type Document, type Row, type Definition, type Field } from './schema';
import { properties } from './properties';
import { localeEdge } from './locale';

interface Target { doc: Document; record: ResourceRecord; declaration: NativeDefinition }
const byPath = new Set(['texture', 'audio', 'script', 'loot', 'trade']);
const mapping = (name: string) => name === 'icon' || name === 'terrain';
const kind = (name: string) => name === 'behaviorAnimation' ? 'animation' :
  name === 'behaviorController' ? 'controller' : name;
// A file's path identity and its first named row must be different IDs before
// a second row is added. Otherwise adding a sibling silently rekeys that row.
const collections = new Set([
  'animation', 'controller', 'behaviorAnimation', 'behaviorController', 'model', 'render', 'sound',
  'blockSound', 'namedSound', 'uiControl', 'uiVariable', 'musicDefinitions', 'languageNames',
  'dialogue', 'aimCategories'
]);

function declarations(doc: Document, previous: Row | undefined, locales: ReadonlyMap<string, string>) {
  const present = doc.facts?.definitions ?? [];
  const definitions = present.filter(d => !!d.field.length && !mapping(d.type));
  const old = previous?.file.definitions ?? [];
  const children = old.some(d => d.id !== previous?.owner) || definitions.length > 1 ||
    definitions.some(d => collections.has(d.type));
  // A registry may acquire collection support after a direct definition
  // was saved. That owner's ID must continue to identify its named row.
  const direct = old.find(def => def.id === doc.record.id);
  if (children && !direct) doc.record.kind = kind(doc.record.kind) + 'Collection';
  const assigned = new Map<NativeDefinition, ResourceRecord>();
  const available = new Set(old);
  const descriptors: Definition[] = [];
  // Match only declarations owned by this file. Once a file is a collection,
  // reducing it to one entry never collapses the remaining child into its container.
  for (const d of present) {
    const { field: at, type: registry, key: asKey, id } = d;
    if (!definitions.includes(d)) {
      assigned.set(d, doc.record);
      continue;
    }
    const raw = asKey ? at.at(-1) : read(doc.data, at);
    if (typeof raw !== 'string' || !raw) continue;
    const exact = [...available].filter(v => v.registry === registry && (locales.get(v.id) ?? v.key) === raw);
    let prior = exact.length === 1 ? exact[0] : undefined;
    if (!prior && old.length === 1 && definitions.length === 1 && old[0].registry === registry) prior = old[0];
    if (prior) available.delete(prior);
    const child = children && prior?.id !== doc.record.id;
    const record: ResourceRecord = child ? {
      id: prior?.id ?? uuid(),
      name: raw, kind: kind(registry), key: raw, properties: {}, references: []
    } : doc.record;
    if (child) doc.children.push(record);
    record.key = raw;
    assigned.set(d, record);
    descriptors.push({ id: record.id, registry, key: raw, at });
    doc.points.push({ owner: record.id, at, position: asKey ? 'key' : 'value', binding: { field: 'key' } });
  }
  if (descriptors.length) doc.file.definitions = descriptors;
  return assigned;
}

const targets = new Map<string, readonly Use['type'][]>([['stack', ['item', 'block']]]);

// Role prefixes come from roleFor below. Expanded registries must resolve to
// the same set for both graph binding and a reviewed declaration edit.
export function roleTargets(role: string, kind: Use['type']) {
  const split = role.indexOf('/');
  if (split < 1) return false;
  const registry = role.slice(0, split);
  return targets.get(registry)?.includes(kind) ?? registry === kind;
}

function roleFor(record: ResourceRecord, use: Use) {
  const primaryIcon = use.type === 'icon' && record.kind === 'item' &&
    ['minecraft:icon', 'default', 'texture'].includes(String(use.field.at(-1)));
  const base = primaryIcon ? 'icon' : use.type + '/' + use.field.map(part => String(part)
    .replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
  let role = base;
  for (let i = 2; record.references.some(edge => edge.role === role); i++) role = base + '/' + i;
  return role;
}

export function bind(docs: Document[], prior: ReadonlyMap<string, Row>, projectId: string,
  previous?: ReadonlyMap<string, ResourceRecord>) {
  const index = new Map<string, Target[]>();
  const records = new Map<NativeDefinition, ResourceRecord>();
  const locales = new Map<string, string>();
  if (previous) {
    const names = new Map<string, string>();
    for (const doc of docs) if (doc.record.kind === 'translation' && typeof doc.record.properties.locale === 'string') {
      names.set(doc.record.id, doc.record.properties.locale);
    }
    for (const row of prior.values()) for (const def of row.file.definitions ?? []) {
      if (def.registry !== 'languageNames') continue;
      const owner = previous.get(def.id);
      const edge = owner && localeEdge(owner, def.at);
      const locale = edge && names.get(edge.target);
      if (locale) locales.set(def.id, locale);
    }
  }
  for (const doc of docs) {
    const declared = declarations(doc, prior.get(doc.record.id), locales);
    for (const [declaration, record] of declared) {
      const key = identity(declaration.type, declaration.id);
      const list = index.get(key) ?? [];
      list.push({ doc, record, declaration });
      index.set(key, list);
      records.set(declaration, record);
    }
  }
  function resolve(doc: Document, use: Use) {
    const types = targets.get(use.type) ?? [use.type];
    const all = types.flatMap(type => index.get(identity(type, use.id)) ?? []);
    const eligible = all.filter(target => !target.doc.file.subpack || target.doc.file.subpack === doc.file.subpack);
    const local = eligible.filter(target => target.doc.file.member === doc.file.member);
    if (use.type === 'locale' || use.type === 'bpLocale') {
      return local.filter(target => target.doc.file.subpack === doc.file.subpack);
    }
    const pool = local.length ? local : eligible;
    const layer = pool.filter(target => target.doc.file.subpack === doc.file.subpack);
    return layer.length ? layer : pool;
  }
  const aliases = new Map<NativeDefinition, Target>();
  for (const doc of docs) {
    for (const def of doc.facts?.definitions ?? []) {
      if (!mapping(def.type)) continue;
      const uses = doc.facts!.uses.filter(use => use.from === def && use.type === 'texture');
      if (uses.length !== 1) continue;
      const resolved = resolve(doc, uses[0]);
      if (resolved.length === 1) aliases.set(def, resolved[0]);
    }
  }
  for (const doc of docs) {
    const used = new Set(doc.points.map(point => pointKey(point.at, point.position === 'key')));
    for (const use of doc.facts?.uses ?? []) {
      const owner = (use.from && records.get(use.from)) ?? doc.record;
      const found = resolve(doc, use);
      let target = found.length === 1 ? found[0] : undefined;
      if (target && mapping(use.type)) target = aliases.get(target.declaration);
      let binding: Field;
      if (!target || use.implicit || use.inactive) {
        binding = {
          field: 'literal', registry: use.type,
          state: use.implicit || use.inactive ? 'dynamic' : found.length ? 'ambiguous' :
            use.value.startsWith('minecraft:') ? 'external' : 'missing'
        };
      } else {
        const role = roleFor(owner, use);
        owner.references.push({ role, target: target.record.id });
        binding = { field: 'reference', role,
          form: mapping(use.type) ? 'atlasKey' : use.type === 'texture' ? 'texturePath' :
            byPath.has(use.type) ? 'path' : 'key',
          ...(mapping(use.type) ? { via: use.value } : target.record.key ? { via: target.record.key } : {})
        };
      }
      const key = pointKey(use.field, use.key);
      if (!doc.data || !use.field.length || used.has(key) || use.span) continue;
      const actual = use.key ? use.field.at(-1) : read(doc.data, use.field);
      if (actual !== use.value) continue;
      used.add(key);
      doc.points.push({ owner: owner.id, at: use.field, position: use.key ? 'key' : 'value', binding });
    }
    if (!doc.path.startsWith('Sources/')) properties(doc, projectId);
  }
}
