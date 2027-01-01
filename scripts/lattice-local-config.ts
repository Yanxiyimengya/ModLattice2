import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { UserConfig } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
export function latticeLocalConfig(): UserConfig {
  const library = resolve(root, process.env.LATTICE_UI_ROOT || '../LatticeUI', 'dist/library');
  return {
    resolve: {
      dedupe: ['vue'],
      alias: [
        { find: /^lattice-ui\/style\.css$/, replacement: resolve(library, 'lattice-ui.css') },
        { find: /^lattice-ui$/, replacement: resolve(library, 'lattice-ui.mjs') }
      ]
    }
  };
}
