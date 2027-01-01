import { defineConfig } from 'vite';
import { latticeLocale } from './scripts/lattice-locale';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue(), latticeLocale()],
  optimizeDeps: { exclude: ['lattice-ui'] },
  base: './',
  build: {
    outDir: 'dist',
    rollupOptions: { input: ['index.html', 'particle-preview.html'] },
    // Keep even the smallest KaTeX font on our own origin, as required by CSP.
    assetsInlineLimit: file => /KaTeX_.*\.(?:woff2?|ttf)$/i.test(file) ? false : undefined,
  },
});
