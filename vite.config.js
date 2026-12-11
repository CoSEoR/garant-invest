import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const entry = fileURLToPath(new URL('./frontend/js/main.js', import.meta.url));

export default defineConfig({
  root: projectRoot,
  publicDir: false,
  plugins: [tailwindcss()],
  build: {
    outDir: 'public/assets',
    emptyOutDir: true,
    manifest: false,
    sourcemap: false,
    rollupOptions: {
      input: entry,
      output: {
        entryFileNames: 'main.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: (assetInfo) => {
          const names = assetInfo.names ?? (assetInfo.name ? [assetInfo.name] : []);
          if (names.some((name) => name.endsWith('.css'))) {
            return 'main.css';
          }
          return 'media/[name]-[hash][extname]';
        },
      },
    },
  },
});
