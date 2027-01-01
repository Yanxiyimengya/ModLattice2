import { ResourceGraph } from './graph';
import { limits, outputPath, projectPath, uuidPattern, validatePaths } from './paths';
import { View } from './view';
import {
  ProjectError, type BuildAdapter, type BuildCache, type BuildFile, type BuildResult,
  type BuildUnit, type KernelHost, type ProjectSnapshot,
} from './types';

function copy(files: readonly BuildFile[]): readonly BuildFile[] {
  return files.map(file => ({ path: file.path, bytes: new Uint8Array(file.bytes) }));
}

export class MemoryBuildCache implements BuildCache {
  #rows = new Map<string, { fingerprint: string; files: readonly BuildFile[] }>();
  async read(key: string, fingerprint: string) {
    const row = this.#rows.get(key);
    if (!row) return undefined;
    return row.fingerprint === fingerprint ? copy(row.files) : 'discarded' as const;
  }
  async write(key: string, fingerprint: string, files: readonly BuildFile[]) {
    this.#rows.set(key, { fingerprint, files: copy(files) });
  }
  async clear() {
    const size = this.#rows.size;
    this.#rows.clear();
    return size;
  }
}

type Hash = (data: unknown) => string;

// Condense resource cycles before computing dependency hashes. Iterative DFS
// avoids call-stack exhaustion and repeated walks of long shared chains.
function resourceKeys(snapshot: ProjectSnapshot, platform: string, hash: Hash, loader?: string): Map<string, string> {
  const graph = new ResourceGraph(snapshot);
  const seen = new Set<string>(), order: string[] = [];
  for (const root of [...snapshot.content.keys(), ...snapshot.assets.keys()]) {
    if (seen.has(root)) continue;
    const stack = [{ id: root, at: 0 }];
    seen.add(root);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const edge = graph.references(top.id)[top.at++];
      if (!edge) { order.push(top.id); stack.pop(); }
      else if (!seen.has(edge.target)) {
        seen.add(edge.target);
        stack.push({ id: edge.target, at: 0 });
      }
    }
  }
  seen.clear();
  const groups: string[][] = [];
  for (const id of order.reverse()) {
    if (seen.has(id)) continue;
    const group = [id];
    seen.add(id);
    for (const member of group) for (const edge of graph.users(member)) {
      if (!seen.has(edge.owner)) { seen.add(edge.owner); group.push(edge.owner); }
    }
    groups.push(group.sort());
  }

  const keys = new Map<string, string>();
  for (const group of groups.reverse()) {
    const dependencies = new Set<string>();
    const rows = group.map(id => {
      const item = snapshot.content.get(id) ?? snapshot.assets.get(id)!;
      const file = (snapshot.content.has(id) ? 'content/' : 'assets/') + id + '.json';
      for (const edge of graph.references(id)) {
        const dependency = keys.get(edge.target);
        if (dependency) dependencies.add(dependency);
      }
      const row = [file, snapshot.hashes.get(file), item.source && snapshot.hashes.get(item.source),
        snapshot.hashes.get('extensions/' + platform + '/' + id + '.json')];
      // Include absence too: adding/removing an override changes the entire
      // referencing closure, including all members of a resource cycle.
      if (loader) row.push(snapshot.hashes.get('extensions/' + platform + '-' + loader + '/' + id + '.json'));
      return row;
    });
    const fingerprint = hash([rows, [...dependencies].sort()]);
    for (const id of group) keys.set(id, fingerprint);
  }
  return keys;
}

// Only build steps must form a DAG. Keep declaration order for independent
// units and materialize no obsolete outputs from previous plans.
function executionOrder(plan: readonly BuildUnit[]): BuildUnit[] {
  const units = new Map<string, BuildUnit>();
  const remaining = new Map<string, number>(), users = new Map<string, string[]>();
  const ready: BuildUnit[] = [];
  if (plan.length > limits.files) throw new ProjectError('build-unit-count');
  for (const unit of plan) {
    if (!unit.key || units.has(unit.key)) throw new ProjectError('duplicate-unit', unit.key);
    const deps = [...new Set(unit.dependsOn)];
    const row = { key: unit.key, inputs: [...unit.inputs], dependsOn: deps, build: unit.build.bind(unit) };
    units.set(row.key, row);
    if (!deps.length) ready.push(row);
    remaining.set(unit.key, deps.length);
    for (const dep of deps) {
      const list = users.get(dep) ?? [];
      list.push(unit.key);
      users.set(dep, list);
    }
  }
  for (const key of users.keys()) if (!units.has(key)) throw new ProjectError('missing-build-dependency', key);
  for (const unit of ready) for (const key of users.get(unit.key) ?? []) {
    const count = remaining.get(key)! - 1;
    remaining.set(key, count);
    if (!count) ready.push(units.get(key)!);
  }
  if (ready.length !== units.size) throw new ProjectError('build-cycle');
  return ready;
}

function checked(files: readonly BuildFile[]): readonly BuildFile[] {
  let total = 0;
  for (const file of files) {
    outputPath(file.path);
    if (!(file.bytes instanceof Uint8Array)) throw new ProjectError('invalid-output', file.path);
    total += file.bytes.length;
    if (total > limits.total) throw new ProjectError('output-limit');
  }
  validatePaths(files.map(f => f.path));
  return copy(files);
}

export function createBuilder({ host, cache = new MemoryBuildCache() }: { host: KernelHost; cache?: BuildCache }) {
  const trusted = new Map<string, { fingerprint: string; digest: string }>();
  const hash: Hash = input => host.digest(host.encode(JSON.stringify(input)));
  const outputDigest = (files: readonly BuildFile[]) =>
    hash(files.map(file => [file.path, host.digest(file.bytes)]));
  return {
    async build(snapshot: ProjectSnapshot, profileId: string, adapter: BuildAdapter,
      { fresh = false }: { fresh?: boolean } = {}): Promise<BuildResult> {
      const profile = snapshot.profiles.get(profileId);
      if (!profile) throw new ProjectError('missing-profile', profileId);
      const { id, version } = adapter;
      if (profile.platform !== id || !version) throw new ProjectError('unsupported-platform', profile.platform);
      const units = executionOrder(await adapter.plan(snapshot, profile));
      const resources = units.some(u => u.inputs.some(path => uuidPattern.test(path)))
        ? resourceKeys(snapshot, id, hash, profile.loader?.id) : undefined;
      const profileDigest = snapshot.hashes.get('profiles/' + profile.id + '.json');
      const profileHash = profile.loader ? hash([profileDigest,
        snapshot.hashes.get('extensions/' + id + '/project.json'),
        snapshot.hashes.get('extensions/' + id + '-' + profile.loader.id + '/project.json')]) : profileDigest;
      const keys = new Map<string, string>(), results = new Map<string, readonly BuildFile[]>();
      const stats = { hits: 0, discarded: 0, rebuilt: 0 };
      const output = new Map<string, Uint8Array>();
      let size = 0;
      const session=units.length ? await cache.beginBuild?.() : undefined;
      const access=session??cache;
      try {
        for (const unit of units) {
          const key = hash(['build-1', snapshot.manifest.id, id, profileId, unit.key]);
          const dependencies = new Map<string, readonly BuildFile[]>();
          for (const name of unit.dependsOn ?? []) dependencies.set(name, results.get(name)!);
          const inputs = unit.inputs.map(input => {
            const value = uuidPattern.test(input) ? resources?.get(input)
              : (projectPath(input), snapshot.hashes.get(input));
            if (!value) throw new ProjectError('missing-input', input);
            return [input, value];
          });
          const fingerprint = hash([key, version, profileHash, inputs, [...dependencies.keys()].map(k => [k, keys.get(k)])]);
          let files: readonly BuildFile[] | undefined;
          if (!fresh) {
            const cached = await access.read(key, fingerprint);
            if (cached !== undefined && cached !== 'discarded') {
              const proof = trusted.get(key);
              const candidate = checked(cached);
              if (!proof || proof.fingerprint !== fingerprint || proof.digest === outputDigest(candidate)) files = candidate;
            }
            if (cached !== undefined && !files) ++stats.discarded;
          }
          if (!files) {
            files = checked(await unit.build({ snapshot, profile, dependencies: new View(dependencies, copy) }));
            await access.write(key, fingerprint, files);
            ++stats.rebuilt;
          } else ++stats.hits;
          const digest = outputDigest(files);
          trusted.set(key, { fingerprint, digest });
          keys.set(unit.key, hash([fingerprint, digest]));
          results.set(unit.key, files);
          for (const file of files) {
            if (output.has(file.path)) throw new ProjectError('path-collision', file.path);
            size += file.bytes.length;
            if (size > limits.total) throw new ProjectError('output-limit');
            output.set(file.path, file.bytes);
          }
        }
        validatePaths(output.keys());
        return { files: new View(output, data => new Uint8Array(data)), stats };
      } finally {await session?.finish();}
    },
  };
}
