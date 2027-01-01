import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { unzipSync } from 'fflate';
import { pngSize } from '../../texture';

// Paths come only from the user's local Java installation or an explicit
// process setting. A project / renderer cannot request arbitrary files.
const resources = {
  item: 'misc/enchanted_glint_item.png',
  armor: 'misc/enchanted_glint_armor.png',
  wide: 'entity/player/wide/steve.png',
  slim: 'entity/player/slim/steve.png',
} as const;
const base = 'assets/minecraft/textures/';
const limit = 128 * 1024;
export type ReferenceImages = Partial<Record<keyof typeof resources, string>>;

function readLimited(file: string, max: number) {
  const info = statSync(file);
  if (!info.isFile() || info.size > max) throw Error('Invalid client resource');
  return readFileSync(file);
}

// Scan the ZIP directory off the Electron main thread, inflate only four
// small entries and keep only the validated PNGs for this process lifetime.
function readImages(source: string) {
  const images: ReferenceImages = {};
  const keys = Object.keys(resources) as (keyof typeof resources)[];
  const entries = new Set(keys.map((key) => base + resources[key]));
  const jar = source.toLowerCase().endsWith('.jar')
    ? unzipSync(readLimited(source, 96 * 1024 * 1024), {
        filter: (entry) =>
          entries.has(entry.name) && entry.originalSize > 0 && entry.originalSize <= limit && entry.size <= limit,
      })
    : undefined;
  for (const key of keys) {
    const file = base + resources[key];
    try {
      const bytes = jar ? jar[file] : readLimited(path.join(source, file), limit);
      const size = key === 'wide' || key === 'slim' ? 64 : 128;
      if (!bytes || bytes.length > limit) continue;
      const { width, height } = pngSize(bytes);
      if (width === size && height === size)
        images[key] = 'data:image/png;base64,' + Buffer.from(bytes).toString('base64');
    } catch {
      /* An incomplete installation can still supply the other images. */
    }
  }
  return images;
}

if (!isMainThread && workerData?.previewJava26) {
  try {
    parentPort!.postMessage(readImages(workerData.previewJava26));
  } catch {
    parentPort!.postMessage({});
  }
}

let pending: Promise<ReferenceImages> | undefined;
export function previewReference(appData: string) {
  const source =
    process.env.MODLATTICE_JAVA_26_3 ||
    path.join(appData, process.platform === 'darwin' ? 'minecraft' : '.minecraft', 'versions', '26.3', '26.3.jar');
  return (pending ??= new Promise<ReferenceImages>((resolve) => {
    const worker = new Worker(__filename, { workerData: { previewJava26: source } });
    worker.once('message', resolve);
    worker.once('error', () => resolve({}));
    worker.once('exit', () => resolve({}));
  }).catch(() => ({})));
}
