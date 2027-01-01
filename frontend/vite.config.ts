import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Serves frontend/manifest.webmanifest during development, copies it to dist on build,
 * and injects the exact built static asset manifest into dist/service-worker.js so the
 * PWA caches every JS/CSS/font/icon bundle reliably for full offline operation.
 */
function penyePwaPlugin(): Plugin {
  const manifestSource = path.resolve(__dirname, 'manifest.webmanifest');
  const swSource = path.resolve(__dirname, 'public/service-worker.js');

  return {
    name: 'penye-pwa-assets',
    configureServer(server) {
      server.middlewares.use('/manifest.webmanifest', (_req, res, next) => {
        if (!fs.existsSync(manifestSource)) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.end(fs.readFileSync(manifestSource, 'utf-8'));
      });
    },
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(distDir)) return;

      if (fs.existsSync(manifestSource)) {
        fs.copyFileSync(manifestSource, path.join(distDir, 'manifest.webmanifest'));
      }

      const precacheUrls: string[] = [
        './',
        './index.html',
        './offline.html',
        './manifest.webmanifest',
      ];

      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else {
            const rel = path.relative(distDir, full).replace(/\\/g, '/');
            if (rel === 'service-worker.js') continue;
            const url = `./${rel}`;
            if (!precacheUrls.includes(url)) {
              precacheUrls.push(url);
            }
          }
        }
      };

      walk(distDir);

      if (fs.existsSync(swSource)) {
        const swTemplate = fs.readFileSync(swSource, 'utf-8');
        const buildVersion = process.env.VITE_APP_VERSION || '1.0.0';
        const cacheTag = `penye-static-v${buildVersion}-${Date.now().toString(36)}`;
        const compiledSw = swTemplate
          .replace("'__PENYE_CACHE_NAME__'", JSON.stringify(cacheTag))
          .replace(
            /const PRECACHE_ASSETS = \[[\s\S]*?\];/,
            `const PRECACHE_ASSETS = ${JSON.stringify(precacheUrls, null, 2)};`
          );
        fs.writeFileSync(path.join(distDir, 'service-worker.js'), compiledSw, 'utf-8');
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), penyePwaPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'dexie', 'lucide-react'],
          charts: ['chart.js', 'react-chartjs-2'],
          exportTools: ['jspdf', 'jspdf-autotable', 'xlsx'],
        },
      },
    },
  },
});
