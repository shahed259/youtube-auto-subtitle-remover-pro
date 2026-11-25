/**
 * Builds the extension in three passes, because each context needs a different module format:
 *   side panel     -> ES modules + HTML
 *   service worker -> one ES module (no code-splitting, so wake-up needs no extra loads)
 *   content script -> one IIFE (Chrome does not load content scripts as modules)
 */
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build, type InlineConfig } from 'vite';
import { createManifest } from '../src/manifest/manifest.ts';

// VS Code on Windows opens folders as `d:\...` but Node resolves packages as `D:\...`. Without one
// canonical spelling the bundle gets two copies of React and the panel renders blank.
const root = realpathSync.native(resolve(import.meta.dirname, '..'));
process.chdir(root);
const outDir = resolve(root, 'dist');
const watch = process.argv.includes('--watch');
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  version: string;
};

const base: InlineConfig = {
  configFile: false,
  root,
  mode: watch ? 'development' : 'production',
  logLevel: 'warn',
  resolve: { alias: { '@': resolve(root, 'src') } },
  define: {
    __APP_VERSION__: JSON.stringify(version),
    'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production'),
  },
};

const shared = {
  outDir,
  // Cleaned once below: three passes share this directory, also in watch mode.
  emptyOutDir: false,
  chunkSizeWarningLimit: 650, // Loaded from disk, not over a network.
  target: 'chrome120',
  sourcemap: watch ? ('inline' as const) : false,
  minify: !watch,
  watch: watch ? {} : null,
};

function singleFile(entry: string, fileName: string, format: 'es' | 'iife'): InlineConfig {
  return {
    ...base,
    publicDir: false,
    build: {
      ...shared,
      lib: { entry: resolve(root, entry), formats: [format], name: '_', fileName: () => fileName },
    },
  };
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir);

await build({
  ...base,
  base: './',
  plugins: [react(), tailwindcss()],
  publicDir: resolve(root, 'public'),
  build: {
    ...shared,
    modulePreload: { polyfill: false },
    rolldownOptions: { input: resolve(root, 'sidepanel.html') },
  },
});
await build(singleFile('src/background/index.ts', 'background.js', 'es'));
await build(singleFile('src/content/studio/index.ts', 'studio.js', 'iife'));
writeFileSync(
  resolve(outDir, 'manifest.json'),
  `${JSON.stringify(createManifest(version), null, 2)}\n`,
);
console.log(`Built extension v${version} -> ${outDir}`);
