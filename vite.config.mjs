// Build settings for the new front end (issue #67). Its source is in client/, and
// `npm run build` writes it to public/next/, which LayerLoft serves at /next/ while
// the rewrite is under way. Git ignores public/next/: the build makes it.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import vuetify from 'vite-plugin-vuetify';

const here = path => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here('./client'),
  base: '/next/',
  plugins: [
    vue(),
    // Puts in only the Vuetify parts that the pages use.
    vuetify({ autoImport: true })
  ],
  // `npm run dev:client` serves the new pages with live reload and sends API calls
  // to a LayerLoft running on port 3000 (or the one in LAYERLOFT_URL).
  server: {
    proxy: {
      '/api': process.env.LAYERLOFT_URL || 'http://127.0.0.1:3000',
      '/uploads': process.env.LAYERLOFT_URL || 'http://127.0.0.1:3000',
      '/store-files': process.env.LAYERLOFT_URL || 'http://127.0.0.1:3000'
    }
  },
  build: {
    outDir: here('./public/next'),
    emptyOutDir: true
  }
});
