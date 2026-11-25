/** Security audit of the production build: `npm run audit:build` (after `npm run build`). */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { auditBuild } from './audit-rules.ts';
import { outputFolder } from './output.ts';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, outputFolder());
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  version: string;
};

const files = new Map<string, string>();
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const full = join(entry.parentPath, entry.name);
  const path = full.slice(dist.length + 1).replaceAll('\\', '/');
  files.set(path, path.endsWith('.png') ? '' : readFileSync(full, 'utf8'));
}

const problems = auditBuild(files, version);
for (const problem of problems) console.error(`FAIL  ${problem}`);
if (problems.length > 0) process.exit(1);
console.log(`Security audit passed: ${files.size} files, v${version} (${outputFolder()}).`);
