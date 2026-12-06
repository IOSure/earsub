import { build } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.resolve(rootDir, 'dist');
const coreEntry = path.resolve(rootDir, '../core/src/index.ts');

const isWatch = process.argv.includes('--watch');

async function runBuild() {
  fs.rmSync(distDir, { recursive: true, force: true });

  // 1. Build HTML UI pages (popup.html + options.html) and copy public/
  await build({
    root: rootDir,
    base: './',
    publicDir: path.resolve(rootDir, 'public'),
    plugins: [react()],
    resolve: {
      alias: {
        '@earsub/core': coreEntry,
      },
    },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: isWatch ? {} : null,
      rollupOptions: {
        input: {
          popup: path.resolve(rootDir, 'popup.html'),
          options: path.resolve(rootDir, 'options.html'),
          offscreen: path.resolve(rootDir, 'offscreen.html'),
        },
      },
    },
  });

  // 2. Build MV3 Background Service Worker (ES module, self-contained)
  await build({
    root: rootDir,
    publicDir: false,
    resolve: {
      alias: {
        '@earsub/core': coreEntry,
      },
    },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: isWatch ? {} : null,
      lib: {
        entry: path.resolve(rootDir, 'src/background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. Build MAIN-world Page Bridge (IIFE, lightweight network/player caption observer)
  await build({
    root: rootDir,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: isWatch ? {} : null,
      lib: {
        entry: path.resolve(rootDir, 'src/page-bridge/index.ts'),
        name: 'EarSubPageBridge',
        formats: ['iife'],
        fileName: () => 'page-bridge.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 4. Build Content Script (classic IIFE, single file for YouTube / Bilibili / X)
  await build({
    root: rootDir,
    publicDir: false,
    resolve: {
      alias: {
        '@earsub/core': coreEntry,
      },
    },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: isWatch ? {} : null,
      lib: {
        entry: path.resolve(rootDir, 'src/content/index.ts'),
        name: 'EarSubContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  console.log('\n✅ EarSub Chrome extension built cleanly to packages/extension/dist');
}

runBuild().catch((err) => {
  console.error('❌ Extension build failed:', err);
  process.exit(1);
});
