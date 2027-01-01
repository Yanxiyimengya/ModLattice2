import { basename, extname } from 'node:path';
import { unzip, type Unzipped } from 'fflate';
import type { WorkspaceHost } from '../../application/platform';
import { maxProjectEntries, visibleName } from '../../files';
import { failure } from '../../i18n';
import { MemoryStorage, outputPath, ProjectStore } from '../../kernel';
import { folded, roots } from '../../kernel/paths';
import { nodeHost, NodeStorage } from '../node';
import { entry, readBytes } from '../node/files';

const manifest = 'modlattice.json';
const archiveLimit = 64 * 1024 * 1024;
const managed = new Set<string>([manifest, ...roots]);

export function availableName(name: string, names: string[]) {
  const taken = new Set(names.map(folded));
  let candidate = name;
  for (let index = 2; taken.has(folded(candidate)); index++) {
    const suffix = ' (' + index + ')';
    candidate = name.slice(0, 255 - suffix.length) + suffix;
  }
  return candidate;
}

async function projectFiles(source: string) {
  if (extname(source).toLowerCase() !== '.zip') throw failure('project.invalidImport');
  if ((await entry(source, false)).size > BigInt(archiveLimit)) throw failure('errors.archiveSize');
  const bytes = await readBytes(source, archiveLimit);
  const seen = new Set<string>();
  const members = new Map<string, { path: string; size: number }>();
  const manifests: string[] = [];
  let total = 0;
  const archive = await new Promise<Unzipped>((resolve, reject) => {
    unzip(bytes, {
      filter({ name, originalSize, size, compression }) {
        // Some Windows archivers write backslashes even in ZIP member names.
        // Normalize before both traversal and duplicate checks.
        const normalized = name.replaceAll('\\', '/').replace(/^\.\//, '');
        const directory = normalized.endsWith('/');
        const path = directory ? normalized.slice(0, -1) : normalized;
        const key = folded(path);
        try { outputPath(path); } catch { throw failure('errors.archivePath'); }
        if (seen.has(key)) throw failure('errors.archivePath');
        seen.add(key);
        total += originalSize;
        if (seen.size > maxProjectEntries || originalSize > archiveLimit || total > 2 * archiveLimit)
          throw failure('errors.archiveLimit');
        if (!compression && size !== originalSize) throw failure('errors.archiveRead');
        if (directory) return false;
        if (path === manifest || path.endsWith('/' + manifest)) manifests.push(path);
        const [first, second] = key.split('/');
        if (!managed.has(first) && !managed.has(second)) return false;
        members.set(name, { path, size: originalSize });
        return true;
      },
    }, (error, result) => error ? reject(failure('errors.archiveRead')) : resolve(result));
  });
  if (manifests.length !== 1 || manifests[0].split('/').length > 2) throw failure('project.invalidImport');
  const prefix = manifests[0].slice(0, -manifest.length);
  const files = new Map<string, Uint8Array>();
  // Match NodeStorage's project roots. Never unpack unrelated files, local agent
  // state or executable helpers that happen to be beside a project in a ZIP.
  for (const [name, member] of members) {
    if (!member.path.startsWith(prefix)) continue;
    const path = member.path.slice(prefix.length);
    const data = archive[name];
    if (data?.byteLength !== member.size) throw failure('errors.archiveRead');
    if (managed.has(folded(path.split('/')[0]))) files.set(path, data);
  }
  return files;
}

function describe(host: WorkspaceHost, store: ProjectStore, root: string) {
  const { snapshot } = store;
  const profile = snapshot.manifest.defaultProfile;
  const driver = host.platforms.forProfile(snapshot, profile);
  const view = driver.attach(store, host.cache);
  const info = view.project(root, profile);
  driver.check(info);
  // Validate the same logical files as opening, without mounting or switching sessions.
  view.logicalHashes(snapshot, profile);
  return info;
}

export async function prepareProjectZip(host: WorkspaceHost, source: string) {
  const files = await projectFiles(source);
  const store = await ProjectStore.open(nodeHost, new MemoryStorage(nodeHost, files));
  const info = describe(host, store, basename(source));
  const name = visibleName(info.name) ? info.name : basename(source, extname(source));
  const bytes = Array.from(files.values()).reduce((total, file) => total + file.byteLength, 0);
  return {
    preview: { project: info, name, files: files.size, bytes },
    // Keep the verified bytes in the main process. Replacing the ZIP while
    // the confirmation is visible cannot change what gets written.
    async extract(folder: string, directory: string) {
      const destination = await host.destination(folder, directory);
      await host.reserve(destination);
      try {
        const changes = Array.from(files, ([path, after]) => ({ path, before: null, after }));
        await new NodeStorage(destination).apply(new Map(), changes, true);
        return { ...info, path: destination };
      } catch (error) {
        await host.discardEmpty(destination);
        throw error;
      }
    },
  };
}
