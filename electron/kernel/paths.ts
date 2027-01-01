import { ProjectError } from './types';

const MiB = 1024 * 1024;
export const limits = Object.freeze({
  files: 150_000, source: 256 * MiB, json: 400 * MiB, total: 1536 * MiB,
  history: 80, historyBytes: 256 * MiB, depth: 256, tokens: 8_000_000,
});

export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const digestPattern = /^[0-9a-f]{64}$/;
export const roots = ['content', 'assets', 'profiles', 'sources', 'extensions'] as const;
export const folded = (name: string) => name.normalize('NFC').toLowerCase();

function safeName(part: string): boolean {
  return !!part && part.length <= 255 && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(part)
    && !/^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)
    && !/^(?:\.git|\.svn|node_modules)$|^\.modlattice/i.test(part);
}

export function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(id) && safeName(id);
}

export function outputPath(path: string): string {
  const parts = typeof path === 'string' ? path.split('/') : [];
  if (!parts.length || parts.length > 64 || !parts.every(safeName)) throw new ProjectError('unsafe-path', path);
  return path;
}

export type FileAddress =
  | { type: 'manifest' }
  | { type: 'content' | 'assets' | 'sources' | 'profiles'; id: string }
  | { type: 'extensions'; platform: string; id: string };

export function projectPath(path: string): FileAddress {
  if (path === 'modlattice.json') return { type: 'manifest' };
  const parts = outputPath(path).split('/');
  const dir = parts[0];
  const file = parts[parts.length - 1];
  const suffix = file.lastIndexOf('.');
  const id = file.slice(0, suffix);
  if (parts.length === 2 && dir === 'sources' && uuidPattern.test(id)
    && /^\.[a-zA-Z0-9_-]{1,32}$/.test(file.slice(suffix))) return { type: dir, id };
  if (file.slice(suffix) === '.json') {
    if (parts.length === 2) {
      if (dir === 'profiles' && validId(id)) return { type: dir, id };
      if ((dir === 'assets' || dir === 'content') && uuidPattern.test(id)) return { type: dir, id };
    }
    if (parts.length === 3 && dir === 'extensions' && validId(parts[1])
      && (id === 'project' || uuidPattern.test(id))) return { type: dir, platform: parts[1], id };
  }
  throw new ProjectError('unmanaged-path', path);
}

export function validateSize(path: string, length: number): void {
  const max = path.startsWith('sources/') ? limits.source : limits.json;
  if (length > max) throw new ProjectError('file-limit', path);
}

export function validatePaths(paths: Iterable<string>): void {
  const seen = new Set<string>();
  const directories = new Map<string, string>();
  for (const path of paths) {
    const key = folded(path);
    if (seen.has(key) || directories.has(key)) throw new ProjectError('path-collision', path);
    seen.add(key);
    if (seen.size > limits.files) throw new ProjectError('file-count');
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
      const folder = path.slice(0, slash), lower = folded(folder);
      const first = directories.get(lower);
      if (seen.has(lower) || (first !== undefined && first !== folder)) throw new ProjectError('path-collision', path);
      directories.set(lower, folder);
    }
  }
}
