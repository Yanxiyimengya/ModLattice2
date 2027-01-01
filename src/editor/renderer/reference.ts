import type { ReferenceImages } from '../../../electron/platforms/bedrock/previewReference';
import { decode } from './resolve';

export type Reference = Partial<Record<keyof ReferenceImages, HTMLImageElement>>;
let loading: Promise<Reference> | undefined;

export async function decodeReference(images: ReferenceImages) {
  const result: Reference = {};
  await Promise.all(
    (['wide', 'slim', 'item', 'armor'] as const).map(async (key) => {
      const url = images[key];
      if (!url) return;
      try {
        const img = await decode(url);
        const size = key === 'wide' || key === 'slim' ? 64 : 128;
        if (img.naturalWidth === size && img.naturalHeight === size) result[key] = img;
      } catch {
        /* Leave only the missing slot on the editor fallback. */
      }
    })
  );
  return result;
}

export function localReference() {
  return (loading ??= fetch('/preview/java-26.3', { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : {}))
    .then(decodeReference)
    .catch(() => ({})));
}
