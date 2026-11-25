/**
 * Runs a dev tool with a predictable environment: `node scripts/run.ts <vitest|playwright> ...args`
 *
 * - The working directory is normalized first. VS Code on Windows opens folders as `d:\...` while
 *   Node resolves modules as `D:\...`; Vitest then loads itself twice and every suite fails.
 * - Playwright browsers live inside node_modules, not in the machine-wide cache.
 */
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const CLI: Record<string, string> = {
  vitest: 'node_modules/vitest/vitest.mjs',
  playwright: 'node_modules/@playwright/test/cli.js',
};

const [tool = '', ...args] = process.argv.slice(2);
const cli = CLI[tool];
if (!cli) throw new Error(`Unknown tool "${tool}". Expected: ${Object.keys(CLI).join(', ')}`);

const root = realpathSync.native(resolve(import.meta.dirname, '..'));
const result = spawnSync(process.execPath, [resolve(root, cli), ...args], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: '0' },
});
process.exit(result.status ?? 1);
