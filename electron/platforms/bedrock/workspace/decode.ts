import { validateTerrain } from '../native/dimension';
import { isDeepStrictEqual } from 'node:util';
import { loaders, isPortable } from '../../../application/itemTargets';
import { validatePortableFields } from './portableFields';
import { provisionTargets } from './targetProfiles';
import type { ProjectInfo } from '../../../api';
import { documentJson, strictJson, type Roots } from '../bedrock';
import { digest, uuid } from '../../../hosts/node';
import { currentFormat, sharedField, type JsonValue, type ProjectEdit, type ProjectSnapshot, type ResourceRecord } from '../../../kernel';
import { readStructure } from '../native/structure';
import { projectType } from '../projectTypes';
import { scan, sourceKind } from '../references/scan';
import { textureDefaults } from '../../../texture';
import { ensure, extensionPath, isObject, projectPath, textOf } from '../schema';
import { registryOf, encode, rows, type Index } from './codec';
import { bind } from './graph';
import { addRecord, fileEdit, removeRecords } from './merge';
import { texture } from './images';
import { preserveTexture } from './artwork';
import { checkLocaleMoves } from './locale';
import {decodeLocalization} from './localized';
import type { Tree } from './io';
import { imports, metadata, read, suffix, type Document, type FileIdentity,
  type Layout, type Member, type Row } from './schema';

type Role = Member['role'];
const sidecar = (path: string) => /^(?:lattice|Sources)\//i.test(path);
function membership(tree: Tree, info: ProjectInfo, previous?: Layout) {
  const roots = new Map<string, Role>();
  roots.set('', projectType(info.type) === 'world' || tree.files.has('level.dat') ? 'world' : 'loose');
  for (const dir of tree.directories) {
    if (/^(?:behavior_packs\/[^/]+|BP)$/i.test(dir)) roots.set(dir + '/', 'behavior');
    if (/^(?:resource_packs\/[^/]+|RP)$/i.test(dir)) roots.set(dir + '/', 'resource');
  }
  for (const [name, bytes] of tree.files) {
    if (!/(^|\/)manifest\.json$/i.test(name) || sidecar(name) || name.includes('/subpacks/')) continue;
    const prefix = name.slice(0, -'manifest.json'.length);
    try {
      const doc: unknown = strictJson(textOf(bytes));
      if (isObject(doc) && Array.isArray(doc.modules)) for (const module of doc.modules) {
        if (!isObject(module)) continue;
        if (module.type === 'resources') roots.set(prefix, 'resource');
        if (module.type === 'world_template') roots.set(prefix, 'world');
        if (module.type === 'data' || module.type === 'script') roots.set(prefix, 'behavior');
      }
    } catch { /* Preserve malformed packs for native diagnostics and explicit repairs. */ }
  }
  const members: Member[] = [];
  for (const [root, role] of [...roots].sort(([a], [b]) => a.length - b.length || a.localeCompare(b, 'en'))) {
    const parent = [...members].reverse().find(m => m.role === 'world' && root.startsWith(m.root));
    const prev = previous?.members.find(m => m.root === root);
    members.push({ ...prev, id: prev?.id ?? uuid(), role, root, parent: parent?.id });
  }
  return members;
}

const field = (value: unknown, key: string) => isObject(value) && typeof value[key] === 'string' ? value[key] : undefined;
const extensionKind: Record<string, string> = {
  'lattice/project.json': 'projectSettings', 'lattice/texture-bindings.json': 'textureBindings',
  'lattice/imports.json': 'importRules', 'lattice/folders.json': 'folders'
};

function document(path: string, content: Uint8Array, member: Member, previous?: Row): Document {
  const relative = path.slice(member.root.length);
  const subpack = /^subpacks\/([^/]+)\//.exec(relative);
  const file: FileIdentity = {
    id: previous?.file.id ?? uuid(), member: member.id, path: subpack ? relative.slice(subpack[0].length) : relative,
    ...(subpack ? { subpack: subpack[1] } : {})
  };
  const roots: Roots = member.role === 'resource' ? { rp: '' } : member.role === 'behavior' ? { bp: '' } :
    member.role === 'world' ? { world: true } : { bp: '', rp: '' };
  const native = file.path;
  const typed = !sidecar(path) ? sourceKind(native, roots) : undefined;
  const language = /(?:^|\/)texts\/([a-z]{2,3}_[A-Z]{2})\.lang$/.exec(native);
  const kind = Object.hasOwn(extensionKind, path) ? extensionKind[path] : (path.startsWith('Sources/') ? 'original' :
    path.startsWith('lattice/') ? 'editorData' : language ? 'translation' :
      native === 'manifest.json' ? 'pack' : typed ?? 'file');
  const record: ResourceRecord = {
    id: previous?.owner ?? uuid(), kind, name: previous?.record.name ?? native.split('/').at(-1)!,
    properties: language ? { [sharedField('translation', 'locale')[0]]: language[1] } : {}, references: []
  };
  if (kind === 'texture') record.import = { ...textureDefaults };
  const row: Document = {
    file, path, record, content, points: [], children: [],
    asset: sidecar(path) || ['texture', 'audio', 'model', 'animation', 'behaviorAnimation', 'translation', 'file'].includes(kind)
  };
  try {
    const json = native.toLowerCase().endsWith('.json');
    if ((json || typed === 'script' || typed === 'function') && content.length <= 4 * 1024 * 1024) {
      row.text = textOf(content);
      if (json) row.data = documentJson(native, row.text) as JsonValue;
    }
    if (typed === 'structure') {
      // Scan only the bounded view for local IDs and jigsaw connectors. The
      // source codec keeps the complete binary, including unknown NBT records.
      row.facts = scan(native, roots, '', readStructure(Buffer.from(content)).view);
    } else if (!sidecar(path) && (row.data || typed === 'texture' || typed === 'audio' || typed === 'function' || typed === 'script' || language)) {
      row.facts = scan(native, roots, row.text, row.data);
    }
  } catch {
    // Unreadable documents are source-owned. Their exact bytes survive until
    // the native validator approves an explicit replacement.
    delete row.data;
    delete row.text;
  }
  return row;
}

function originalLinks(docs: Map<string, Document>) {
  const settings = docs.get(imports);
  if (!settings) return;
  const rules = read(settings?.data, ['files']);
  if (!isObject(rules)) return;
  for (const [name, rule] of Object.entries(rules)) {
    const doc = docs.get(name);
    if (!doc || sidecar(name) || !isObject(rule) || typeof rule.source !== 'string') continue;
    const original = docs.get('Sources/' + rule.source);
    if (!original || original.record.kind !== 'original') continue;
    doc.record.references.push({ role: 'original', target: original.record.id });
    settings.record.references.push({ role: 'variant/' + name, target: doc.record.id });
    const config = doc.record.import ?? {};
    for (const key of ['scale', 'algorithm', 'sourceHash', 'output', 'folder', 'batch']) {
      const value = rule[key];
      if (typeof value === 'string' || typeof value === 'number') config[key] = value;
    }
    doc.record.import = config;
    for (const setting of ['scale', 'algorithm', 'loop', 'sourceHash', 'output'] as const) {
      const value = rule[setting];
      if (setting === 'loop' && doc.record.kind === 'audio' && typeof value === 'boolean') {
        doc.record.properties[sharedField('audio', 'loop')[0]] = value;
      }
      else if (setting === 'sourceHash' && value === digest(original.content)) { /* Verified original. */ }
      else if (setting === 'output' && value === digest(doc.content)) { /* Verified output. */ }
      else if (!((setting === 'scale' || setting === 'algorithm') && doc.record.kind === 'texture' &&
        (typeof value === 'string' || typeof value === 'number'))) continue;
      settings.points.push({ owner: doc.record.id, at: ['files', name, setting], position: 'value',
        binding: { field: 'import', setting } });
    }
  }
}

// Re-scanning old lexical input can discover a new declaration or reference.
// An unrelated save must not rewrite that file. A newly used definition,
// however, must be persisted in the same transaction as its first consumer.
function bindingWrites(docs: Map<string, Document>, prior: Map<string, Row>, index: Index,
  touched: ReadonlySet<string>) {
  const writes = new Set<Document>();
  const discovered = new Map<string, Document>();
  let targetsChanged = false;
  for (const path of touched) {
    const doc = docs.get(path);
    if (!doc || !prior.has(doc.record.id)) targetsChanged = true;
  }
  for (const doc of docs.values()) {
    const previous = prior.get(doc.record.id);
    const definitions = doc.file.definitions ?? [];
    const old = previous?.file.definitions ?? [];
    for (const def of definitions) {
      if (!old.some(d => d.id === def.id && d.registry === def.registry)) discovered.set(def.id, doc);
    }
    if (!previous || previous.file.member !== doc.file.member || previous.path !== doc.path) {
      targetsChanged = true;
      writes.add(doc);
    } else if (touched.has(doc.path)) {
      writes.add(doc);
      // Path definitions and atlas aliases are not necessarily named rows.
      if (doc.facts?.definitions.some(d => !d.field.length || d.type === 'terrain' || d.type === 'icon') ||
        old.length !== definitions.length || definitions.some(def => discovered.has(def.id) ||
          index.records.get(def.id)?.key !== def.key)) targetsChanged = true;
    }
  }
  if (targetsChanged) for (const doc of docs.values()) {
    if (writes.has(doc)) continue;
    const links = prior.get(doc.record.id)?.file.links ?? [];
    const records = [doc.record, ...doc.children];
    if (links.length !== records.reduce((n, row) => n + row.references.length, 0) || records.some(row =>
      row.references.some(edge => !index.records.get(row.id)?.references.some(other =>
        other.role === edge.role && other.target === edge.target)))) writes.add(doc);
  }
  // Set iteration includes newly admitted providers and terminates on cycles.
  for (const doc of writes) for (const row of [doc.record, ...doc.children]) {
    for (const edge of row.references) {
      const provider = discovered.get(edge.target);
      if (provider) writes.add(provider);
    }
  }
  return writes;
}

export function decode(tree: Tree, info: ProjectInfo, base?: ProjectSnapshot,
  moves: ReadonlyMap<string, string> = new Map(), names?: ReadonlyMap<string, string>,
  touched?: ReadonlySet<string>, visible?: ReadonlyMap<string, Uint8Array>, common?:readonly string[],creationScope:'common'|'java'='common',
  artwork?:import('../../../artwork/workspace').ArtworkUpdate): ProjectEdit[] {
  const index = base ? rows(base) : undefined;
  const managed=index?.layout.generatedPacks??info.generatedPacks;
  const members=managed&&index?index.layout.members:membership(tree,info,index?.layout);
  const byPath = index?.files;
  const prior = new Map<string, Row>();
  const docs = new Map<string, Document>();
  const projectId = base?.manifest.id ?? uuid();
  const oldPaths = new Set(moves.values());
  for (const [path, content] of tree.files) {
    const before = moves.get(path) ?? path;
    const prev = oldPaths.has(path) && !moves.has(path) ? undefined : byPath?.get(before);
    if (prev) prior.set(prev.owner, prev);
    const member = [...members].reverse().find(m => path.startsWith(m.root))!;
    const doc = document(path, content, member, prev);
    doc.record.name = names?.get(path) ?? doc.record.name;
    docs.set(path, doc);
  }
  bind([...docs.values()], prior, projectId, index?.records);
  originalLinks(docs);
  if (index && moves.size) checkLocaleMoves(index, docs, moves, touched);
  // Compare against the approved materialization. A derived hash can differ
  // from the initial import receipt after another variant was resampled.
  // Updating one sidecar entry must not rewrite that unrelated source record.
  const priorRules = touched?.has(imports) ? visible?.get(imports) : undefined;
  let priorFiles: unknown;
  if (priorRules && priorRules.byteLength <= 4 * 1024 * 1024) {
    try { priorFiles = read(documentJson(imports, textOf(priorRules)), ['files']); }
    catch { /* A damaged sidecar has no trusted fields to preserve on repair. */ }
  }
  const variants = new Map<string, string>();
  if (index) for (const doc of docs.values()) {
    const previous = prior.get(doc.record.id);
    const old = previous?.record.references.find(edge => edge.role === 'original');
    if (!previous || !old) continue;
    if (previous.path !== doc.path) {
      const settings = index.files.get(imports)?.record;
      const from = 'variant/' + previous.path, to = 'variant/' + doc.path;
      const rules = read(docs.get(imports)?.data, ['files']);
      ensure(touched?.has(imports) && isObject(rules) && !Object.hasOwn(rules, previous.path) &&
        doc.record.references.some(edge => edge.role === 'original' && edge.target === old.target) &&
        settings?.references.some(edge => edge.role === from && edge.target === doc.record.id) &&
        !settings.references.some(edge => edge.role === to), 'variantMove', imports);
      variants.set(from, to);
    }
    const source = index.owners.get(old.target);
    if (source && !docs.has(source.path)) {
      // A missing original must not silently turn a shared variant into its own source.
      ensure(touched?.has(imports) && doc.record.references.some(edge => edge.role === 'original'),
        'original', source.path);
    }
  }
  const settings = docs.get(metadata)?.data;
  const type = field(settings, 'type') ?? info.type;
  const version = field(settings, 'minecraftVersion') ?? info.version;
  const manifest = {
    ...base?.manifest, format: 'modlattice', formatVersion: currentFormat, id: projectId,
    name: field(settings, 'name') ?? info.name, namespace: field(settings, 'namespace') ?? info.namespace ?? 'studio',
    defaultProfile: base?.manifest.defaultProfile ?? 'release'
  };
  const localization=decodeLocalization(docs,members,projectId,base,index,touched,visible);
  const layout: Layout = {
    ...index?.layout, ...(managed&&{generatedPacks:true}), layout: 'workspace', version: 1, type: projectType(type) ?? 'native', members:managed?members.filter(m=>!m.root):members,
    directories: tree.directories.filter(dir=>!managed||!/^([BR]P)(\/|$)/.test(dir)), files: [], owners: [...docs.values()].map(doc => doc.record.id).sort(),
    localization:localization.native,
    defaults: index?.layout.defaults ?? {
      kind: info.kind, type: info.type, ...(info.namespace ? { namespace: true } : {}),
      ...(info.platform ? { platform: info.platform } : {}),
      ...(info.experiments ? { experiments: info.experiments } : {}),
      ...(info.image && !settings ? { image: info.image } : {})
    }
  };
  const edits: ProjectEdit[] = [
    { path: 'modlattice.json', value: manifest }, { path: projectPath, value: layout },...localization.edits
  ];
  // A code author can opt in when creating a script. The neutral UUID record
  // is authoritative after creation, including after a move or explicit migration.
  let scriptTarget=false;
  if(base&&touched)for(const path of touched){
    const doc=docs.get(path);
    if(!doc||byPath?.has(path)||prior.has(doc.record.id))continue;
    if(doc.record.kind==='block')doc.record.properties.scope='bedrock';
    if(doc.record.kind!=='script')continue;
    const marker=/^\/\/ @modlattice (common|java|fabric|forge|neoforge)[ \t]*(?:\r?\n|$)/.exec(doc.text??'');
    if(!marker)continue;
    doc.record.properties.scope=marker[1]==='common'?'common':'java';
    if(loaders.some(l=>l===marker[1]))doc.record.properties.loaders=[marker[1]];
    scriptTarget=true;
  }
  const defaultScope=field(settings,'defaultScope')??info.defaultScope;
  const projectTargets=(!base||touched?.has(metadata))&&(defaultScope==='common'||defaultScope==='java');
  if (projectTargets||common?.length||scriptTarget) {
    // Provision project targets even before the first resource is authored.
    for (const path of common??[]) {
      const doc=docs.get(path);
      ensure(doc && !byPath?.has(path) && touched?.has(path) &&
        isPortable(doc.record.kind), 'change', path);
      doc.record.properties.scope=creationScope;
      if(doc.record.kind==='texture'&&docs.get(common![0])?.record.kind==='item')
        doc.record.properties.followItemScope=true;
    }
    edits.push(...provisionTargets(base));
  }
  if (!base) {
    for (const mode of ['debug', 'release']) edits.push({
      path: 'profiles/' + mode + '.json',
      value: { id: mode, mode, version, platform: info.platform ?? 'bedrock', options: { output: names ? 'addon' : 'auto' } }
    });
  } else if (field(settings, 'minecraftVersion') && version !== base.profiles.get(manifest.defaultProfile)?.version) {
    const profile = base.profiles.get(manifest.defaultProfile)!;
    edits.push({ path: 'profiles/' + profile.id + '.json', value: { ...profile, version } });
  }
  const writes = touched && index && bindingWrites(docs, prior, index, touched);
  const retained = new Set<string>();
  // Keep provenance and Java links in the neutral record, outside Bedrock's owned slots.
  const imported=new Map(artwork?.files.map(f=>[f.path,f.origin]));
  const originals = new Map([...docs.values()].map(doc => [doc.record.id, doc]));
  for (const doc of [...docs.values()].sort((a, b) => Number(b.record.kind === 'item') - Number(a.record.kind === 'item'))) {
    const { record, content, path } = doc;
    const previous = prior.get(record.id);
    const preserved = previous && base && preserveTexture(doc, previous, base, visible?.get(previous.path), edits, retained);
    const records = [record, ...doc.children];
    const links = records.flatMap(row => row.references.map(edge => ({ id: row.id, role: edge.role })));
    const importsAffected = path === imports && record.references.some(edge => {
      const target = originals.get(edge.target);
      return target && touched?.has(target.path);
    });
    const ruleChanged = touched?.has(imports) && (record.references.some(r => r.role === 'original') ||
      previous?.record.references.some(r => r.role === 'original')) &&
      !isDeepStrictEqual(read(priorFiles, [path]), read(docs.get(imports)?.data, ['files', path]));
    const langChanged=doc.lang!==undefined&&!isDeepStrictEqual(previous?.file,doc.lang);
    if (previous && !imported.has(path) && artwork?.binding?.path!==path && writes && !writes.has(doc) && !ruleChanged && !importsAffected && !langChanged) {
      retained.add(previous.owner);
      for (const def of previous.file.definitions ?? []) retained.add(def.id);
      continue;
    }
    for (const old of previous?.file.definitions ?? []) {
      if (doc.file.definitions?.some(def => def.id === old.id && def.registry === old.registry)) continue;
      // A changed scanner cannot retire an existing declaration or the
      // metadata attached to it on an unrelated or reclassified source.
      ensure(touched?.has(path) && (read(doc.data, old.at) === undefined ||
        doc.file.definitions?.some(def => def.registry === old.registry)), 'definition', path);
    }
    for (const row of records) retained.add(row.id);
    if (links.length) doc.file.links = links;
    const registry=managed?registryOf(doc):undefined;
    if(registry){
      record.name=registry.kind;
      addRecord(edits,base,record,doc.asset,previous);
      for(const child of doc.children)addRecord(edits,base,child,doc.asset,previous);
      edits.push({path:extensionPath(record.id),value:{version:1,registry}});
      continue;
    }
    const file = encode(doc);
    if (file.codec === 'source' && preserved) file.asset = preserved;
    else if (file.codec === 'source') {
      const original = record.references.find(ref => ref.role === 'original');
      const source = original && originals.get(original.target);
      if (source) {
        try {
          const generated = record.kind === 'texture' ? texture(source.content, record, path) : source.content;
          if (!Buffer.compare(generated, content)) file.asset = source.record.id;
        } catch { /* Non-PNG sources and independently edited outputs retain their own bytes. */ }
      }
      if (file.asset === record.id) {
        record.source = previous?.record.source ?? 'sources/' + record.id + '.' + suffix(path);
        edits.push({ path: record.source, bytes: content });
      }
    }
    const roles = path === imports ? variants : undefined;
    const origin=imported.get(path);
    if(origin)record.properties.artwork={...origin};
    if(artwork?.binding?.path===path){
      if(artwork.binding.motionConfig!==undefined)record.properties.motionConfig=artwork.binding.motionConfig;
      for(const [slot,source] of Object.entries(artwork.binding.links)){
        const target=docs.get(source);
        ensure(target && touched?.has(path),'change',path);
        record.references.push({role:'java/'+slot,target:target.record.id});
      }
    }
    const clear=artwork?.binding?.path===path&&artwork.binding.clearAnimation;
    addRecord(edits, base, record, doc.asset, previous, roles,clear?'java/animation':undefined);
    if(touched?.has(path)&&record.kind==='dimension')validateTerrain(doc.data,String(record.properties.scope));
    if(touched?.has(path)&&(record.properties.scope==='java'||record.properties.scope==='common'))
      validatePortableFields(record.kind,doc.data,record.key??path);
    for (const child of doc.children) addRecord(edits, base, child, doc.asset, previous);
    edits.push(fileEdit(base, extensionPath(record.id), previous?.file, file, roles));
  }
  if (!base) return edits;
  if (index) {
    const deleted = new Set([...(touched ?? [])].filter(path => !docs.has(path) && !oldPaths.has(path)));
    removeRecords(base, index.owners, retained, edits, deleted);
  }
  return edits.filter(edit => !('bytes' in edit) || base.hashes.get(edit.path) !== digest(edit.bytes));
}
