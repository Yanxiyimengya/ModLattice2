import { mkdtemp, rmdir } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectInfo } from '../../../api';
import {scopes} from '../../../application/itemTargets';
import { exclusions,projection } from './isolation';
import { strictJson } from '../bedrock';
import type { PackageRequest } from '../compatibility/report';
import { experimentNames, type Experiments } from '../compatibility/target';
import { buildPackage, preparePacks } from '../export';
import { createBuildCache, createProject, digest, nodeHost } from '../../../hosts/node';
import { cacheGeneration } from '../../../hosts/node/cache';
import { entry, exists, identity } from '../../../hosts/node/files';
import { withApprovedFiles } from '../../../hosts/node/guard';
import { createBuilder, MemoryStorage, ProjectStore, type BuildAdapter, type BuildProfile, type BuildUnit,
  type ProjectSnapshot } from '../../../kernel';
import { unspecifiedVersion } from '../projectTypes';
import { verifyMembers } from '../package';
import { checkBudget, sameFiles, type Files } from '../projection';
import { ensure, isObject, projectPath, textOf } from '../schema';
import { archiveKey, type CachedArchive, type PublishOptions } from './archive';
import { renderer, rows } from './codec';
import { decode } from './decode';
import { profileOutput, requireProfile, textureOutputs } from './profiles';
import { checkTree, emptyTree, mountTree, readTree, updateTree, verifyTree, type BedrockChange,
  type CommitOptions, type Tree } from './io';
import { metadata, type Location } from './schema';

export type { BedrockChange, CommitOptions };

const engineMember = (name: string) => !/^(lattice|Sources)\//.test(name);
const blocked = new WeakSet<ProjectStore>();
interface ExpectedCommit {
  expected: Files;
  hashes: ReadonlyMap<string, string>;
}
function approved(review: ExpectedCommit, files: Files, snapshot: ProjectSnapshot) {
  ensure(review.hashes.size === snapshot.hashes.size && [...review.hashes].every(
    ([path, hash]) => snapshot.hashes.get(path) === hash), 'approval');
  sameFiles(review.expected, files);
}

function configured(snapshot: ProjectSnapshot, id: string) {
  const profile = snapshot.profiles.get(id);
  ensure(profile && profile.platform === 'bedrock', 'profile', id);
  return profile;
}

// Scope affects publication only. The editable mount must keep every source
// file, including files excluded from this particular output.
function stage(snapshot: ProjectSnapshot, profile: BuildProfile, engineOnly: boolean, target?: string): BuildUnit[] {
  requireProfile(profile, target);
  const index = rows(snapshot);
  const render = renderer(snapshot, index);
  const overrides = textureOutputs(snapshot, index, profile);
  const defaultProfile = 'profiles/' + snapshot.manifest.defaultProfile + '.json';
  const all = [...index.files.values()];
  const atlases = all.filter(row => /^textures\/(?:item|terrain)_texture\.json$/i.test(row.file.path));
  const excluded=exclusions(index);
  const patches=projection(index,excluded,path=>render(index.files.get(path)!));
  return all.filter(row => !excluded.has(row.path) && (!engineOnly || engineMember(row.path))).map(row => {
    const inputs = new Set([projectPath, 'modlattice.json', row.owner]);
    for (const def of row.file.definitions ?? []) inputs.add(def.id);
    if(patches.has(row.path))for(const path of excluded)inputs.add(index.files.get(path)!.owner);
    if (row.path === metadata) inputs.add(defaultProfile);
    if(row.file.codec==='lang'){
      inputs.add('content/'+index.localization.id+'.json');
      inputs.add('content/'+row.file.locale+'.json');
    }
    if (row.file.codec === 'json' && row.file.slots.some(s => s.field === 'reference' && s.form === 'atlasKey')) {
      for (const atlas of atlases) inputs.add(atlas.owner);
    }
    return { key: row.file.id, inputs: [...inputs],
      build: () => [{ path: row.path, bytes: patches.get(row.path) ?? overrides.get(row.path)?.() ?? render(row) }] };
  });
}
const makeAdapter = (engineOnly: boolean, target?: string): BuildAdapter => Object.freeze({
  id: 'bedrock', version: 'workspace.9' + (target ? '/' + target : ''),
  plan: (snapshot: ProjectSnapshot, profile: BuildProfile) => stage(snapshot, profile, engineOnly, target)
});
export const bedrockAdapter = makeAdapter(false);
const engineAdapter = makeAdapter(true);

export function materialize(base: ProjectSnapshot, profileId: string): Tree {
  configured(base, profileId);
  const index = rows(base);
  const render = renderer(base, index);
  const files = new Map<string, Uint8Array>();
  for (const location of index.files.values()) files.set(location.path, render(location));
  return checkTree(files, index.layout.directories);
}

function describe(snapshot: ProjectSnapshot, root: string, profile: BuildProfile): ProjectInfo {
  const { name, namespace } = snapshot.manifest;
  const common = { name, path: root, version: profile.version };
  const index = rows(snapshot);
  const settings = index.layout.defaults;
  const info: ProjectInfo = {
    ...common, kind: settings.kind, type: settings.type, metadataHash: null,
    ...(settings.namespace ? { namespace } : {}), ...(settings.platform ? { platform: settings.platform } : {}),
    ...(settings.image ? { image: settings.image } : {}), ...(settings.experiments ? { experiments: { ...settings.experiments } } : {})
  };
  const location = index.files.get(metadata);
  if (!location) return info;
  const render = renderer(snapshot, index);
  const data = render(location);
  const value: unknown = strictJson(textOf(data));
  ensure(isObject(value) && value.formatVersion === 1 && typeof value.type === 'string' &&
    typeof value.name === 'string' && typeof value.minecraftVersion === 'string', 'metadata');
  const experiments: Experiments = {};
  if (isObject(value.experiments)) for (const key of Object.keys(experimentNames)) {
    const flag = value.experiments[key];
    if (typeof flag === 'boolean') experiments[key as keyof Experiments] = flag;
  }
  const old = index.files.get('lattice/language.json');
  if (old && experiments.betaApis === undefined) {
    try {
      const previous: unknown = strictJson(textOf(render(old)));
      if (isObject(previous) && typeof previous.betaApis === 'boolean') experiments.betaApis = previous.betaApis;
    } catch { /* Optional historical settings do not invalidate project metadata. */ }
  }
  const icon = isObject(value.icon) ? value.icon : {};
  const image = typeof icon.image === 'string' && icon.image.length <= 512000 &&
    /^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(icon.image) ? icon.image : undefined;
  const defaultScope=scopes.find(scope=>scope===value.defaultScope);
  return { ...common, namespace, type: value.type, platform: typeof value.platform === 'string' ? value.platform : 'bedrock',
    ...(defaultScope && {defaultScope}),
    metadataHash: digest(data), kind: typeof icon.preset === 'string' && icon.preset.trim() ? icon.preset : 'island',
    image, experiments };
}

function compare(expected: Tree, actual: Tree) {
  sameFiles(expected.files, actual.files);
  ensure(expected.directories.length === actual.directories.length &&
    expected.directories.every((path, index) => actual.directories[index] === path), 'directories');
}

export async function importBedrockDirectory(root: string, project: ProjectInfo): Promise<ProjectStore> {
  const info = structuredClone(project);
  ensure(!info.platform || info.platform === 'bedrock', 'platform');
  const relative = path.relative(info.path, root);
  ensure(path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep), 'nestedImport');
  const tree = await readTree(info.path, true);
  const data = tree.files.get(metadata);
  ensure((data ? digest(data) : null) === info.metadataHash, 'metadataConflict');
  return create(root, info, tree, async () => compare(tree, await readTree(info.path, true)));
}

export async function importFiles(root: string, info: ProjectInfo, files: Files, names: ReadonlyMap<string, string>) {
  return create(root, info, checkTree(files), undefined, names);
}

async function create(root: string, info: ProjectInfo, tree: Tree, verify?: () => Promise<void>,
  names?: ReadonlyMap<string, string>) {
  const edits = decode(tree, { ...info, version: info.version || unspecifiedVersion }, undefined, undefined, names);
  const preview = await ProjectStore.create(nodeHost, new MemoryStorage(nodeHost), edits);
  compare(tree, materialize(preview.snapshot, preview.snapshot.manifest.defaultProfile));
  await verify?.();
  return createProject(root, edits);
}

const mainProfile = (base: ProjectSnapshot) => base.manifest.defaultProfile;

export function bedrockWorkspace(store: ProjectStore, userData: string) {
  const diskCache = createBuildCache(userData);
  const builder = createBuilder({ host: nodeHost, cache: diskCache });
  let archive: CachedArchive | undefined;
  let epoch = 0;
  function invalidateArchive() { archive = undefined; epoch++; }
  const cache = new WeakMap<ProjectSnapshot, Map<string, Tree>>();
  const mounted = new Map<string, ReadonlyMap<string,string>>();

  function tree(base: ProjectSnapshot, profileId: string) {
    configured(base, profileId);
    const profiles = cache.get(base) ?? new Map<string, Tree>();
    const saved = profiles.get(profileId);
    if (saved) return saved;
    const result = materialize(base, profileId);
    profiles.set(profileId, result);
    cache.set(base, profiles);
    return result;
  }

  function current(base: ProjectSnapshot) {
    ensure(!blocked.has(store), 'reopenRequired');
    ensure(base === store.snapshot, 'stale');
  }

  async function guard(base: ProjectSnapshot) {
    current(base);
    try {
      await store.verify(base);
      current(base);
    } catch (error) {
      invalidateArchive();
      throw error;
    }
  }

  async function checkRoot(root: string) {
    const key = path.resolve(root);
    ensure(mounted.get(key)?.get(key) === identity(await entry(key, true)), 'mountIdentity');
  }

  async function generate(base: ProjectSnapshot, profileId: string, fresh: boolean, engineOnly = false, target?: string) {
    current(base);
    if (fresh) invalidateArchive();
    const adapter = target !== undefined && target !== base.profiles.get(profileId)?.version
      ? makeAdapter(engineOnly, target) : engineOnly ? engineAdapter : bedrockAdapter;
    const result = await builder.build(base, profileId, adapter, { fresh });
    checkTree(result.files, engineOnly ? [] : rows(base).layout.directories);
    current(base);
    return result;
  }

  async function build(profileId = mainProfile(store.snapshot), options: { fresh?: boolean; engineOnly?: boolean } = {}) {
    const base = store.snapshot;
    const engineOnly = !!options.engineOnly;
    const result = await generate(base, profileId, !!options.fresh, engineOnly);
    if (engineOnly) checkBudget(result.files);
    await guard(base);
    return result;
  }

  function output(profileId = mainProfile(store.snapshot)) {
    return profileOutput(configured(store.snapshot, profileId));
  }

  function project(root: string, profileId = mainProfile(store.snapshot)) {
    const base = store.snapshot;
    return describe(base, root, configured(base, profileId));
  }

  async function verifyMount(root: string, base = store.snapshot, profileId = mainProfile(base)) {
    current(base);
    await checkRoot(root);
    const resolved=path.resolve(root);
    const exact=await verifyTree(resolved,tree(base,profileId),true,undefined,mounted.get(resolved));
    await checkRoot(root);
    current(base);
    return exact;
  }

  async function verify(root: string, base = store.snapshot, profileId = mainProfile(base)) {
    await verifyMount(root, base, profileId);
    await guard(base);
  }

  async function stageFiles<T>(profileId: string, fresh: boolean,
    consume: (info: ProjectInfo, files: Files, variants: ReadonlyMap<string,string>) => Promise<T>, engineOnly = false, readOnlyMount?:string, target?:string) {
    const base = store.snapshot;
    const result = await generate(base, profileId, fresh, engineOnly, target);
    const editView = tree(base, profileId);
    const view = checkTree(result.files, engineOnly ? [] : editView.directories);
    const expected = new Map(editView.files);
    const profile = configured(base, profileId);
    const index=rows(base);
    const variants=textureOutputs(base,index,profile);
    const excluded=exclusions(index);
    for(const [path,bytes] of projection(index,excluded,path=>expected.get(path)!))expected.set(path,bytes);
    const verified = new Map<string, string>();
    for (const [path, render] of variants) {
      const bytes = render();
      expected.set(path, bytes);
      verified.set(path, digest(bytes));
    }
    for(const name of excluded) {
      expected.delete(name);
      verified.delete(name);
    }
    if (engineOnly) {
      for (const name of expected.keys()) if (!engineMember(name)) expected.delete(name);
      checkBudget(expected);
    }
    compare(engineOnly ? checkTree(expected) : { ...editView, files: expected }, view);
    await entry(userData, true);
    ensure(!await exists(path.join(userData, 'modlattice.json')), 'staging');
    // The desktop can offer an editor mount to the read-only package writer.
    // Runtime, variants, fresh exports and callers without a registered mount
    // keep their independent staging tree. An unexpected member is a conflict.
    if(readOnlyMount!==undefined&&!engineOnly&&!variants.size&&!fresh&&!excluded.size){
      const root=path.resolve(readOnlyMount);
      ensure(mounted.has(root),'mountIdentity');
      await checkRoot(root);
      current(base);
      const ownership=mounted.get(root);
      const value=await withApprovedFiles(root,view.files,
        ()=>consume(describe(base,root,profile),expected, verified),'bedrock.changedView',view.directories,ownership);
      await checkRoot(root);
      await verifyTree(root,view,false,undefined,ownership);
      await checkRoot(root);
      await guard(base);
      return {value,stats:result.stats};
    }
    const dir = await mkdtemp(path.join(userData, 'bedrock-stage-'));
    const rootId = identity(await entry(dir, true));
    const ownership=await mountTree(dir, view);
    let value: T;
    try {
      current(base);
      value = await withApprovedFiles(dir, view.files,
        () => consume(describe(base, dir, profile), expected, verified), 'bedrock.changedView',view.directories,ownership);
    } finally {
      ensure(identity(await entry(dir, true)) === rootId, 'mountIdentity');
      // updateTree validates the full old tree before unlinking any member.
      await updateTree(dir, view, emptyTree,ownership);
      ensure(identity(await entry(dir,true))===rootId,'mountIdentity');
      await rmdir(dir);
    }
    await guard(base);
    return { value, stats: result.stats };
  }

  function stageOutput<T>(profileId: string, fresh: boolean, consume: (info: ProjectInfo, variants: ReadonlyMap<string,string>) => Promise<T>) {
    return stageFiles(profileId, fresh, (info, _files, variants) => consume(info, variants));
  }

  function prepare(input: readonly BedrockChange[], base: ProjectSnapshot, options: CommitOptions) {
    const { profileId = mainProfile(base), moves = [], directories } = options;
    const original = tree(base, profileId);
    const files = new Map(original.files);
    const touched = new Set<string>();
    for (const change of input) {
      const { path, data, hash } = change;
      const old = original.files.get(path);
      ensure(!touched.has(path) && hash === (old ? digest(old) : null) &&
        (data instanceof Uint8Array || (data === null && old)), 'change', path);
      touched.add(path);
      if (data === null) files.delete(path);
      else files.set(path, data);
    }
    const renames = new Map<string, string>();
    const moved = new Set<string>();
    for (const { from, to } of moves) {
      ensure(!renames.has(to) && !moved.has(from) && touched.has(from) && touched.has(to) &&
        original.files.has(from) && !files.has(from) && files.has(to) && !original.files.has(to), 'move', to);
      moved.add(from);
      renames.set(to, from);
    }
    const expected = checkTree(files, directories ?? original.directories);
    const info = describe(base, '', configured(base, mainProfile(base)));
    const edits = decode(expected, info, base, renames, undefined, touched, original.files, options.common,options.creationScope,options.artwork);
    const next = store.preview(edits, base);
    compare(expected, materialize(next, profileId));
    // Validate only the editable projection here. Each publisher checks its own compatibility.
    return { edits, expected, next };
  }

  async function publish(profileId = mainProfile(store.snapshot), options: PublishOptions = {},readOnlyMount?:string) {
    const base = store.snapshot;
    current(base);
    const profile = configured(base, profileId);
    const { request = output(profileId), review = false, fresh = false, engineOnly = false,
      target = profile.version, reproducible = true } = structuredClone(options);
    requireProfile(profile, target);
    if(readOnlyMount!==undefined&&!await verifyMount(readOnlyMount,base,profileId))readOnlyMount=undefined;
    const generation = cacheGeneration(userData);
    const producer = buildPackage;
    const key = reproducible ? await archiveKey(tree(base, profileId), profile, request, review,
      target, bedrockAdapter.version + (engineOnly ? '/members' : ''), describe(base, '', profile).experiments) : undefined;
    current(base);
    const hit = archive;
    if (!fresh && key && hit?.key === key && hit.base === base && hit.generation === generation && hit.producer === producer) {
      await guard(base);
      if (archive === hit && generation === cacheGeneration(userData)) {
        return { ...structuredClone(hit.value), stats: { hits: hit.count, discarded: 0, rebuilt: 0 }, archiveHit: true };
      }
    }
    const pending = stageFiles(profileId, fresh, async (info, files) => {
      const result = await producer(info, target, reproducible, review, request);
      if (engineOnly) verifyMembers(result.bytes, request, files);
      return result;
    }, engineOnly,readOnlyMount,target);
    const started = epoch;
    const { value, stats } = await pending;
    if (key && generation === cacheGeneration(userData) && epoch === started) {
      archive = { key, base, generation, producer, count: stats.hits + stats.rebuilt, value: structuredClone(value) };
    }
    return { ...value, stats, archiveHit: false };
  }

  return {
    project, build, verify, verifyMount, stageOutput, output,
    ownership(root:string){return new Map(mounted.get(path.resolve(root)));},
    async clear() {
      invalidateArchive();
      return diskCache.clear();
    },
    preview(changes: readonly BedrockChange[], base: ProjectSnapshot, options: CommitOptions = {}) {
      current(base);
      return prepare(changes, base, options).next;
    },
    locations(base = store.snapshot): ReadonlyMap<string, Location> {
      const files = rows(base).files;
      const result = new Map<string, Location>();
      for (const [path, row] of files) result.set(path, { id: row.file.id, owner: row.owner, member: row.file.member });
      return result;
    },
    logicalHashes(base = store.snapshot, profileId = mainProfile(base)): ReadonlyMap<string, string> {
      const result = new Map<string, string>();
      for (const [path, data] of tree(base, profileId).files) result.set(path, digest(data));
      return result;
    },
    async mount(root: string, profileId = mainProfile(store.snapshot)) {
      const base = store.snapshot;
      current(base);
      const resolved=path.resolve(root);
      mounted.set(resolved,await mountTree(resolved,tree(base,profileId)));
      await checkRoot(resolved);
      await guard(base);
      return project(root, profileId);
    },
    async update(root: string, previous: ProjectSnapshot, profileId = mainProfile(store.snapshot)) {
      const base = store.snapshot;
      current(base);
      await checkRoot(root);
      const resolved=path.resolve(root);
      const updated=await updateTree(resolved,tree(previous,profileId),tree(base,profileId),mounted.get(resolved));
      mounted.set(resolved,updated);
      await checkRoot(root);
      current(base);
      return project(root, profileId);
    },
    async commit(label: string, changes: readonly BedrockChange[], base: ProjectSnapshot, options: CommitOptions = {},
      review?: ExpectedCommit) {
      const input = structuredClone(changes);
      const { profileId = mainProfile(base), moves = [], directories, common, creationScope, artwork } = structuredClone(options);
      current(base);
      const { edits, expected, next } = prepare(input, base, { profileId, moves, directories, common, creationScope, artwork });
      if (review) approved(review, expected.files, next);
      const saved = await store.commit(label, edits, base);
      try {
        current(saved);
        const verified = materialize(saved, profileId);
        compare(expected, verified);
        if (review) approved(review, verified.files, saved);
        cache.set(saved, new Map([[profileId, verified]]));
        return saved;
      } catch (error) {
        blocked.add(store);
        throw error;
      }
    },
    package(profileId?:string,options?:PublishOptions) { return publish(profileId,options); },
    packageMounted(root:string,profileId:string,options:PublishOptions) { return publish(profileId,options,path.resolve(root)); },
    async diagnose(profileId = mainProfile(store.snapshot), request: PackageRequest = output(profileId)) {
      const output = structuredClone(request);
      const { value } = await stageOutput(profileId, false, info =>
        preparePacks(info, info.version, false, undefined, true, output));
      return { report: value.report, findings: value.findings };
    }
  };
}
