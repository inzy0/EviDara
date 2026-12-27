import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
// The page is Evidara's home: index.html is written to the site root and its assets to /landing/assets
// (GitHub Pages serves the root at /EviDara/). The rest of the site root is left alone (emptyOutDir: false);
// clean.mjs clears only the old /landing/assets bundle first.
// The code is written against React's API but built with Preact (preact/compat): the same components and hooks in
// about a tenth of react-dom's size. The preset aliases react, react-dom and lucide-react's React import to it.
export default defineConfig({ plugins: [preact()], base: './', build: { outDir: '..', emptyOutDir: false, assetsDir: 'landing/assets' }, server: { port: 5173, open: false } });
