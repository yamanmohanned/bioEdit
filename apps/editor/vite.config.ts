import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the packaged app loads the page from disk. No dev server is used in production.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2023', sourcemap: false, modulePreload: false },
});
