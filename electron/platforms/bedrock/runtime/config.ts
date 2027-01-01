import path from 'node:path';
import { sourceRoot } from '../../../hosts/application/writes';
import { checkEntry, digest, missing, readBytes } from '../../../files';
import { failure, msg } from '../../../i18n';
import { validUUID } from '../native/manifest';
import type { Migration } from '../../../runtime/adapter';
import type { Field, Settings } from '../../../runtime/protocol';
import { dictionary } from '../../../runtime/store';
import type { Receipts } from './deploy';
import { separate } from './packs';
import type { LaunchMethod, Profile, Target, TestWorld } from './types';
import { newWorld } from './world';

const validWorld = (value: unknown): value is TestWorld => dictionary(value) &&
  typeof value.id === 'string' && /^[A-Za-z0-9+-]{11}=$/.test(value.id) &&
  (value.terrain === undefined || value.terrain === 'normal' || value.terrain === 'flat') && typeof value.name === 'string' && typeof value.target === 'string';
const validMethod = (value: unknown): value is LaunchMethod => value === 'load' || value === 'connect' || value === 'manual';
const validFolders = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 16 &&
  new Set(value).size === value.length && value.every(v => typeof v === 'string' && path.isAbsolute(v));

export function profile(value: unknown, key: string): Profile {
  if (value === undefined) return { method: 'load', world: '', worlds: [], dependencies: [] };
  if (!dictionary(value) || !validMethod(value.method) || !validFolders(value.dependencies) ||
      (value.stopPolicy !== undefined && value.stopPolicy !== 'game' && value.stopPolicy !== 'listen') ||
      !Array.isArray(value.worlds) || !value.worlds.every(w => validWorld(w) && w.target === key) ||
      typeof value.world !== 'string' || (value.world && !value.worlds.some(w => w.id === value.world))) {
    throw failure('runtime.worldConflict');
  }
  return { stopPolicy: value.stopPolicy === 'listen' ? 'listen' : 'game', method: value.method, world: value.world, worlds: value.worlds, dependencies: value.dependencies };
}
export function receipts(value: unknown): Receipts {
  if (value === undefined) return {};
  if (!dictionary(value) || !Object.values(value).every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))) {
    throw failure('errors.settingsChanged');
  }
  return value as Receipts;
}
// GDK accounts have different world stores but share the same physical packs.
// Never let one account overwrite files against another account's stale hash.
export const packScope = (packs: string) => digest(Buffer.from(path.resolve(packs).toLowerCase()));

export async function migrate(directory: string, hash: string): Promise<Migration | undefined> {
  const raw = await readBytes(path.join(directory, 'bedrock-' + hash + '.json'), 4 * 1024 * 1024)
    .catch(error => { if (!missing(error)) throw error; });
  if (!raw) return;
  const old = JSON.parse(raw.toString('utf8'));
  const saved = old?.profile;
  if (!saved || !validUUID(old.owner) || typeof saved.target !== 'string' || !Array.isArray(saved.worlds) ||
      !saved.worlds.every(validWorld)) throw failure('errors.settingsChanged');
  const profiles: Record<string, Profile> = Object.create(null);
  const deployments: Record<string, Receipts> = Object.create(null);
  for (const world of saved.worlds as TestWorld[]) {
    (profiles[world.target] ??= profile(undefined, world.target)).worlds.push(world);
  }
  if (saved.target) {
    profiles[saved.target] = profile({ ...saved, worlds: profiles[saved.target]?.worlds ?? [] }, saved.target);
  }
  for (const [folder, hash] of Object.entries(receipts(old.receipts))) {
    const key = packScope(path.dirname(path.dirname(folder)));
    (deployments[key] ??= {})[folder] = hash;
  }
  return { owner: old.owner, selected: saved.target, profiles, deployments };
}

export function fields(target: Target, saved: Profile): Field[] {
  return [
    { kind: 'choice', key: 'world', label: msg('runtime.world'), value: saved.world || saved.worlds[0]?.id || 'new',
      options: [...saved.worlds.map(w => ({ value: w.id, label: w.name + ' · ' + w.id })), { value: 'new', label: msg('runtime.new') }, { value: 'normal', label: msg('runtime.normal') }] },
    { kind: 'choice', key: 'method', label: msg('runtime.launch'), value: target.direct ? saved.method : 'manual',
      options: [
        ...target.direct ? [{ value: 'load', label: msg('runtime.direct') }, { value: 'connect', label: msg('runtime.connect') }] : [],
        { value: 'manual', label: msg('runtime.manualLabel') },
      ] },
    { kind: 'choice', key: 'stopPolicy', label: msg('runtime.stopPolicy'), value: saved.stopPolicy ?? 'game',
      options: [{ value: 'game', label: msg('commands.stopGame') }, { value: 'listen', label: msg('runtime.listenOnly') }] },
    { kind: 'folders', key: 'dependencies', label: msg('runtime.dependencies'), value: saved.dependencies, add: msg('runtime.authorize') },
  ];
}

export async function configure(target: Target, project: { path: string; name: string }, saved: Profile,
  values: Settings, approved: ReadonlySet<string>): Promise<Profile> {
  if (!validMethod(values?.method)) throw failure('runtime.unsupportedAction');
  const deps = values.dependencies;
  if (!validFolders(deps)) throw failure('runtime.singlePack');
  for (const dir of deps) {
    if (!approved.has(dir) && !saved.dependencies.includes(dir)) throw failure('runtime.singlePack');
    separate(dir, project.path);
    separate(dir, sourceRoot(project.path));
    await checkEntry(dir, true);
    await checkEntry(path.join(dir, 'manifest.json'), false);
  }
  const worlds = [...saved.worlds];
  const create = values.world === 'new' || values.world === 'normal';
  if (create) worlds.push(newWorld(target.key, project.name, values.world === 'normal' ? 'normal' : 'flat'));
  const world = create ? worlds.at(-1) : worlds.find(w => w.id === values.world);
  if (!world) throw failure('runtime.worldConflict');
  const stopPolicy = values.stopPolicy ?? saved.stopPolicy ?? 'game';
  if (stopPolicy !== 'game' && stopPolicy !== 'listen') throw failure('runtime.unsupportedAction');
  return { world: world.id, worlds, stopPolicy, method: target.direct ? values.method : 'manual', dependencies: deps };
}
