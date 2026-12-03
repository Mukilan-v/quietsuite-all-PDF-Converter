import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function collectDistFiles(dir, prefix = '') {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectDistFiles(full, rel));
    } else {
      results.push(rel);
    }
  }
  return results;
}

function fullOfflinePrecachePlugin() {
  return {
    name: 'quietsuite-full-precache',
    closeBundle() {
      const distDir = path.resolve('dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const files = collectDistFiles(distDir)
        .filter((rel) => rel !== 'sw.js' && !rel.endsWith('.map'))
        .sort();
      const precacheUrls = ['./', ...files.map((rel) => `./${rel}`)];

      const indexHtmlPath = path.join(distDir, 'index.html');
      const indexContent = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '';
      const hash = crypto
        .createHash('sha256')
        .update(precacheUrls.join('|'))
        .update(indexContent)
        .digest('hex')
        .slice(0, 10);

      let swCode = fs.readFileSync(swPath, 'utf8');
      swCode = swCode.replace(
        /\/\*__CACHE_VERSION__\*\/\s*'[^']*'/,
        `'quietsuite-pwa-${hash}'`
      );
      swCode = swCode.replace(
        /\/\*__PRECACHE_URLS__\*\/\s*\[[\s\S]*?\]/,
        JSON.stringify(precacheUrls, null, 2)
      );
      fs.writeFileSync(swPath, swCode, 'utf8');
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), fullOfflinePrecachePlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8085',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'lucide-react'],
          'vendor-pdf': ['pdfjs-dist', 'pdf-lib'],
          'vendor-docs': [
            '@tiptap/react',
            '@tiptap/starter-kit',
            '@tiptap/extension-table',
            '@tiptap/extension-task-list',
            '@tiptap/extension-task-item',
            'docx',
            'mammoth'
          ]
        }
      }
    }
  }
});
