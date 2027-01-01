import path from 'node:path';
import { sourceRoot } from '../../../hosts/application/writes';
import { array,isObject,record } from '../../../serialization/values';
import { createHash } from 'node:crypto';
import { parse } from 'jsonc-parser';
import type { ProjectInfo } from '../../../api';
import { preparePacks } from '../export';
import {validUUID as uuid,releaseVector} from '../native/manifest';
import { checkEntry, digest, projectFile, readBytes, resources, safeName } from '../../../files';
import { diagnostic, EditorError, failure, msg } from '../../../i18n';
import { projectTypes } from '../projectTypes';
import { capability } from '../compatibility/bedrock';
import { dependencies } from '../language/versions';
import { developmentFolders, type Target } from './types';

export type Files = Record<string, Uint8Array>;
export interface Pack {
  role: 'BP' | 'RP';
  uuid: string;
  version: number[];
  name: string;
  modules: string[];
  scripts: string[];
  required: { uuid: string; version: number[] }[];
  files: Files;
  prefix?: string;
  source: Map<string, { path: string; hash?: string }>;
  directory: string;
  hash: string;
}

export const packGroup = (role: Pack['role']) => developmentFolders[role];

export function filesHash(files: Files) {
  const hash = createHash('sha256');
  for (const key of Object.keys(files).sort()) hash.update(JSON.stringify([key, digest(Buffer.from(files[key]))]));
  return hash.digest('hex');
}
export function separate(a: string, b: string) {
  const inside = (base: string, folder: string) => {
    const rel = path.relative(base, folder);
    return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
  };
  if (inside(a, b) || inside(b, a)) throw failure('runtime.overlap');
}

export function compatibility(project: ProjectInfo, target: Target) {
  if (project.type === projectTypes.world || (project.platform && project.platform !== 'bedrock')) return msg('runtime.unsupported');
  if (!capability(project, 'export').allowed) return msg('errors.targetUnsupported');
  const [major, minor] = target.version.split('.').map(Number);
  const [wantMajor, wantMinor] = project.version.split('.').map(Number);
  if (wantMajor > major || (wantMajor === major && wantMinor > minor)) return msg('runtime.version');
}

export async function resolvePacks(project: ProjectInfo, target: Target, extra: string[], owner: string,
  inputs: { path: string; hash: string }[] = [], signal?: AbortSignal) {
  if (!uuid(owner)) throw failure('runtime.worldConflict');
  const packs: Pack[] = [];
  const ids = new Set<string>();
  const snapshots = new Map<string, { sources: Map<string, string>; names: Set<string> }>();
  let bytes = 0;
  const issue = compatibility(project, target);
  if (issue) throw new EditorError(issue);
  separate(sourceRoot(project.path), target.packs);
  separate(sourceRoot(project.path), target.worlds);
  for (const root of [project.path, ...extra]) {
    signal?.throwIfAborted();
    separate(root, target.packs);
    separate(root, target.worlds);
    await checkEntry(root, true);
    const external = root !== project.path;
    const sources = new Map<string, string>();
    const built = await preparePacks(external ? { ...project, path: root, type: projectTypes.native } : project, project.version, true, sources, false, 'auto', signal);
    snapshots.set(root, { sources, names: new Set(built.entries!.map(entry => entry.path)) });
    if (external && ((built.bp ?? built.rp) !== '' || (built.behavior && built.resource))) throw failure('runtime.singlePack');
    for (const role of ['BP', 'RP'] as const) {
      const output = role === 'BP' ? built.behavior : built.resource;
      const prefix = role === 'BP' ? built.bp : built.rp;
      if (!output || prefix === undefined) continue;
      const { files, compiled } = output;
      const manifest = Buffer.from(files['manifest.json']).toString('utf8').replace(/^\uFEFF/, '');
      const { header, dependencies:deps = [], format_version, modules:rawModules } = record(parse(manifest));
      const invalid = () => failure('errors.manifest', { prefix: path.join(root, prefix) + path.sep });
      if (!isObject(header) || !uuid(header.uuid) || !Array.isArray(rawModules) || !Array.isArray(deps))
        throw invalid();
      const modules = array(rawModules);
      if (!modules.every((m):m is Record<string,unknown> & {uuid:string}=>isObject(m) && uuid(m.uuid))) throw invalid();
      const version=releaseVector(header.version);
      if (format_version !== 2 || !version || !releaseVector(header.min_engine_version) ||
          typeof header.name !== 'string' || !header.name.trim()) throw invalid();
      for (const entry of [header, ...modules]) {
        if (!uuid(entry.uuid) || !releaseVector(entry.version) || ids.has(entry.uuid.toLowerCase())) throw invalid();
        ids.add(entry.uuid.toLowerCase());
      }
      const required: Pack['required'] = [];
      for (const dep of array(deps)) {
        if (!isObject(dep)) throw invalid();
        if (dep?.module_name && !dep.uuid) {
          if (typeof dep.module_name !== 'string' || typeof dep.version !== 'string' ||
            !/^@minecraft\/[\w-]+$/.test(dep.module_name) || !/^\d+\.\d+\.\d+$/.test(dep.version) ||
            ['@minecraft/server-admin', '@minecraft/server-net', '@minecraft/server-editor'].includes(dep.module_name)) {
            throw failure('runtime.api', { reason: String(dep.module_name) + ' ' + String(dep.version) });
          }
        } else if (uuid(dep?.uuid) && !dep.module_name) {
          const pin=releaseVector(dep.version);
          if (!pin) throw invalid();
          required.push({ uuid: dep.uuid.toLowerCase(), version:pin });
        } else throw invalid();
      }
      const issue = dependencies(manifest, { target: project.version, beta: false }).issues[0];
      if (issue) throw failure('runtime.api', { reason: issue.message });
      const scripts = modules.filter(m => m.type === 'script');
      for (const script of scripts) {
        if (role !== 'BP' || script.language !== 'javascript' || typeof script.entry !== 'string' ||
            !script.entry.endsWith('.js') || !Object.hasOwn(files, script.entry)) throw invalid();
      }
      const source: Pack['source'] = new Map();
      const names = new Set<string>();
      for (const [name, data] of Object.entries(files)) {
        bytes += data.byteLength;
        if (bytes > 256 * 1024 * 1024) throw failure('errors.exportLimit');
        if (!name.split('/').every(safeName) || names.has(name.toLowerCase())) throw invalid();
        names.add(name.toLowerCase());
        if (name !== 'manifest.json' && /(^|\/)manifest\.json$/i.test(name)) throw invalid();
        if (external) continue;
        const original = compiled.get(name);
        // A compiler input is known, but JS coordinates cannot be reused for TS.
        source.set(name, original ? { path: original } : { path: prefix + name, hash: digest(Buffer.from(data)) });
      }
      const id = header.uuid.toLowerCase();
      const directory = path.join(target.packs, packGroup(role), 'ML2_' + owner.slice(0, 14) + '_' + id);
      packs.push({ role, uuid: id, name: header.name, version, files, source, directory,
        prefix: external ? undefined : prefix, required, modules: modules.map(m => m.uuid.toLowerCase()),
        scripts: scripts.map(m => m.uuid.toLowerCase()), hash: filesHash(files) });
    }
  }
  // Only deploy the transitive closure rooted in this project. Never search adjacent directories.
  const selected = packs.filter(p => p.prefix !== undefined);
  for (const pack of selected) {
    for (const ref of pack.required) {
      const found = packs.find(p => p.uuid === ref.uuid && p.version.join('.') === ref.version.join('.'));
      if (!found || found === pack) throw failure('runtime.missing', { uuid: ref.uuid, version: ref.version.join('.') });
      if (!selected.includes(found)) selected.push(found);
    }
  }
  // The workspace queue excludes our own writes, but external writers are not
  // serialized. Verify the complete in-memory build before touching the world.
  const local = snapshots.get(project.path)!.sources;
  const changed = (path: string) => failure('errors.file', { path, reason: msg('documents.changed') });
  for (const input of inputs) {
    if (local.has(input.path) && local.get(input.path) !== input.hash) throw changed(input.path);
    local.set(input.path, input.hash);
  }
  for (const [root, { sources, names }] of snapshots) {
    for (const [name, hash] of sources) {
      signal?.throwIfAborted();
      let bytes: Buffer;
      try { bytes = await readBytes(await projectFile(root, name), 64 * 1024 * 1024); }
      catch (error) { throw failure('errors.file', { path: name, reason: diagnostic(error) }); }
      if (digest(bytes) !== hash) throw changed(name);
    }
    for (const entry of await resources(root, true, signal)) if (!names.delete(entry.path)) throw changed(entry.path);
    if (names.size) throw changed(names.values().next().value!);
  }
  return selected;
}
