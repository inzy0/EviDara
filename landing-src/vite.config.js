import { defineConfig } from 'vite';
// The page is Evidara's home: index.html is written to the site root and its assets to /landing/assets
// (GitHub Pages serves the root at /EviDara/). The rest of the site root is left alone (emptyOutDir: false);
// clean.mjs clears only the old /landing/assets bundle first.
// The code is written against React's API but built with Preact (preact/compat): the same components and hooks in
// about a tenth of react-dom's size. esbuild compiles the JSX for Preact, and the aliases below send every React
// import (ours and lucide-react's) to preact/compat. No plugin is needed; in dev an edit reloads the page.
const compat = {
  'react-dom/client': 'preact/compat/client',
  'react-dom': 'preact/compat',
  'react/jsx-runtime': 'preact/jsx-runtime',
  'react/jsx-dev-runtime': 'preact/jsx-dev-runtime',
  react: 'preact/compat',
};
export default defineConfig({
  base: './',
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  resolve: { alias: Object.entries(compat).map(([find, replacement]) => ({ find: new RegExp(`^${find}$`), replacement })) },
  optimizeDeps: { include: ['preact/compat', 'preact/compat/client', 'lucide-react'] },
  build: { outDir: '..', emptyOutDir: false, assetsDir: 'landing/assets' },
  server: { port: 5173, open: false },
});
