// Local previews only. A machine without a reference client can build the
// editor and populate the same cache later from the resource worker.
import { desktopIcons } from '../dist-electron/platforms/bedrock/blocks/stockIcons.js';
import { bedrockIcons } from '../dist-electron/platforms/bedrock/blocks/bedrockIcons.js';

if (process.env.MODLATTICE_BEDROCK_SAMPLES) {
  const native = await bedrockIcons(process.env.MODLATTICE_BEDROCK_SAMPLES).catch(() => undefined);
  if (native) console.log('Bedrock block previews', Object.keys(native.icons).length, native.hit ? 'cached' : 'baked');
}

try {
  const { count, hit, cache, potionIcons, potionHit } = desktopIcons(new Set());
  if (Object.keys(potionIcons).length) console.log('Brewing previews', Object.keys(potionIcons).length, potionHit ? 'cached' : 'baked');
  if (count) console.log('Block previews', count, hit ? 'cached' : cache ? 'baked' : 'memory only');
  else console.log('Block previews skipped (local reference unavailable)');
} catch (error) {
  console.warn('Could not pre-render the optional local block previews.', error.message);
}
