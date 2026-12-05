import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Vite rejects unknown hosts by default. A leading dot allows every
// subdomain, so the preview keeps working when its hostname changes.
const allowedHosts = ['.freebuff.site', '.agent37.app'];

const threeMin = fileURLToPath(new URL('./node_modules/three/build/three.module.min.js', import.meta.url));

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts,
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts,
  },
  resolve: {
    // Exact match only: subpath imports must still resolve normally.
    alias: [{ find: /^three$/, replacement: threeMin }],
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900,
  },
});
