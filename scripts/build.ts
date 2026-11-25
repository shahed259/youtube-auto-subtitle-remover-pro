/**
 * Builds the extension in three passes, because each context needs a different module format:
 *   side panel     -> ES modules + HTML
 *   service worker -> one ES module (no code-splitting, so wake-up needs no extra loads)
 *   content script -> one IIFE (Chrome does not load content scripts as modules)
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build, type InlineConfig } from 'vite';
import { createManifest } from '../src/manifest/manifest.ts';
import { outputFolder } from './output.ts';

// VS Code on Windows opens folders as `d:\...` but Node resolves packages as `D:\...`. Without one
// canonical spelling the bundle gets two copies of React and the panel renders blank.
const root = realpathSync.native(resolve(import.meta.dirname, '..'));
process.chdir(root);
const outDir = resolve(root, outputFolder());
const watch = process.argv.includes('--watch');
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  version: string;
};

/** Same source, same ID: lets the panel, background and Studio tab notice that they differ. */
function sourceHash(): string {
  const src = resolve(root, 'src');
  const files = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((full) => ({ full, path: full.slice(src.length + 1).replaceAll('\\', '/') }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const hash = createHash('sha256').update(version);
  for (const { full, path } of files) {
    hash.update(`\n${path}\n`).update(readFileSync(full, 'utf8').replaceAll('\r\n', '\n'));
  }
  return hash.digest('hex').slice(0, 8);
}
const buildId = watch ? 'dev' : sourceHash();

const base: InlineConfig = {
  configFile: false,
  root,
  mode: watch ? 'development' : 'production',
  logLevel: 'warn',
  resolve: { alias: { '@': resolve(root, 'src') } },
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __BUILD_ID__: JSON.stringify(buildId),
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
console.log(`Built extension v${version} (${buildId}) -> ${outDir}`);
