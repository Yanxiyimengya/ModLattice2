import { PNG } from 'pngjs';
import type { ProjectInfo } from '../../../api';
import { failure, msg } from '../../../i18n';
import { pngSize, validDimensions } from '../../../texture';

const size = 256;
const pngPrefix = 'data:image/png;base64,';

// The picker stores a square 192px PNG. Resample in premultiplied alpha so
// transparent edges retain their colour against the game's backgrounds.
function resizeIcon(source: PNG) {
  if (source.width === size) return source;
  const target = new PNG({ width: size, height: size });
  const axis = Array.from({ length: size }, (_, i) => {
    const at = Math.max(0, (i + 0.5) * source.width / size - 0.5);
    const low = Math.floor(at);
    const fraction = at - low;
    return [[low, 1 - fraction], [Math.min(low + 1, source.width - 1), fraction]];
  });
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let red = 0, green = 0, blue = 0, alpha = 0;
    for (const [sy, wy] of axis[y]) for (const [sx, wx] of axis[x]) {
      const offset = (sy * source.width + sx) * 4;
      const weight = wx * wy * source.data[offset + 3];
      red += source.data[offset] * weight;
      green += source.data[offset + 1] * weight;
      blue += source.data[offset + 2] * weight;
      alpha += weight;
    }
    const out = (y * size + x) * 4;
    target.data[out] = alpha ? Math.round(red / alpha) : 0;
    target.data[out + 1] = alpha ? Math.round(green / alpha) : 0;
    target.data[out + 2] = alpha ? Math.round(blue / alpha) : 0;
    target.data[out + 3] = Math.round(alpha);
  }
  return target;
}

export async function addonIcon(project: ProjectInfo) {
  if (project.image) {
    try {
      const bytes = Buffer.from(project.image.slice(pngPrefix.length), 'base64');
      const dims = pngSize(bytes);
      // Canvas emits non-interlaced PNGs. Bound the decoder's allocation and
      // reject any second header that could replace the checked dimensions.
      if (!validDimensions(dims) || dims.width !== dims.height || bytes[28] !== 0) throw failure('errors.png');
      for (let pos = 33; pos < bytes.length; pos += bytes.readUInt32BE(pos) + 12) {
        if (pos + 12 > bytes.length || bytes.toString('ascii', pos + 4, pos + 8) === 'IHDR') throw failure('errors.png');
      }
      return PNG.sync.write(resizeIcon(PNG.sync.read(bytes)));
    } catch {
      throw failure('errors.file', { path: 'lattice/project.json · icon.image', reason: msg('errors.png') });
    }
  }
  // A loose native directory gets a UI fallback, not a saved project icon.
  if (!project.metadataHash) return;
  const { default: icons } = await import('./icons.json');
  if (Object.hasOwn(icons, project.kind)) return Buffer.from(icons[project.kind as keyof typeof icons], 'base64');
}
