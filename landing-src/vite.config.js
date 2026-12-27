import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Built into ../landing so GitHub Pages serves it at /EviDara/landing/ (relative asset paths).
export default defineConfig({ plugins: [react()], base: './', build: { outDir: '../landing', emptyOutDir: true }, server: { port: 5173, open: false } });
