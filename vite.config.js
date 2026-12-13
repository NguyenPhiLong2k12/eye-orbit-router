import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Electron loads the production renderer from file://, so bundle URLs must
  // stay relative to dist/index.html instead of resolving from the drive root.
  base: './',
  plugins: [react()],
});
