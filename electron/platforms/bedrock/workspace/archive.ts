import type { PackageRequest } from '../compatibility/report';
import type { Experiments } from '../compatibility/target';
import type { buildPackage } from '../export';
import { digest } from '../../../hosts/node';
import type { BuildProfile, ProjectSnapshot } from '../../../kernel';
import { textOf } from '../schema';
import type { Tree } from './io';

export interface PublishOptions {
  request?: PackageRequest;
  review?: boolean;
  fresh?: boolean;
  reproducible?: boolean;
  target?: string;
  engineOnly?: boolean;
}

// The process owns one private copy per workspace. The immutable snapshot
// includes all logical files, dependencies, profile data and source bytes.
// No serialized archive or report is ever trusted on a later process launch.
export interface CachedArchive {
  key: string;
  base: ProjectSnapshot;
  generation: number;
  producer: typeof buildPackage;
  count: number;
  value: Awaited<ReturnType<typeof buildPackage>>;
}

export async function archiveKey(tree: Tree, profile: BuildProfile, request: PackageRequest,
  review: boolean, target: string, adapter: string, experiments?: Experiments) {
  let typescript = false;
  const manifests = new Set<string>();
  for (const [name, bytes] of tree.files) {
    const parts = /^((?:.*\/)?)scripts\/.*\.(js|ts)$/i.exec(name);
    if (!parts) continue;
    if (parts[2].toLowerCase() === 'ts') typescript = true;
    if (Buffer.from(bytes).includes('@minecraft/')) manifests.add(parts[1]);
  }
  const tools: string[] = [adapter, process.versions.node];
  if (typescript || manifests.size) tools.push((await import('typescript')).version);
  // The bundled compiler and ZIP encoder are process-scoped. Offline SDK
  // declarations are read from disk by script validation, so key those too.
  if (manifests.size) {
    try {
      const { dependencies, readType } = await import('../language/versions');
      for (const root of manifests) {
        const data = tree.files.get(root + 'manifest.json');
        if (!data) return;
        const main = tree.files.has(root + 'scripts/main.js') || tree.files.has(root + 'scripts/main.ts');
        const selection = dependencies(textOf(data), { target, platform: profile.platform, experiments }, main);
        for (const entry of [...selection.selected.values(), selection.support, selection.vanilla]) {
          if (entry) tools.push(entry.file, digest(Buffer.from(readType(entry))));
        }
      }
    } catch { return; } // Validation itself decides whether export is allowed.
  }
  return JSON.stringify([profile.id, request, review, target, tools]);
}
