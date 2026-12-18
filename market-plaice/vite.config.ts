import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the built site works from any path (flyworld.me root, a preview URL, or a subfolder).
export default defineConfig({
  base: './',
  plugins: [react()],
});
