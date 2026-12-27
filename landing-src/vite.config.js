import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// The page is Evidara's home: index.html is written to the site root and its assets to /landing/assets
// (GitHub Pages serves the root at /EviDara/). The rest of the site root is left alone (emptyOutDir: false);
// clean.mjs clears only the old /landing/assets bundle first.
export default defineConfig({ plugins: [react()], base: './', build: { outDir: '..', emptyOutDir: false, assetsDir: 'landing/assets' }, server: { port: 5173, open: false } });
