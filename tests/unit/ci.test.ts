import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, '.github/workflows');
const ci = readFileSync(resolve(dir, 'ci.yml'), 'utf8');
const { scripts } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

describe('the CI workflow', () => {
  it('is the only one', () => {
    expect(readdirSync(dir)).toEqual(['ci.yml']);
  });

  it('runs every check the project has', () => {
    const run = [...ci.matchAll(/npm run ([\w:]+)/g)].map(([, name = '']) => name);
    for (const name of run) expect(Object.keys(scripts)).toContain(name);
    for (const name of [
      ...['typecheck', 'lint', 'format:check', 'test'],
      ...['build', 'audit:build', 'e2e', 'perf'],
    ]) {
      expect(run).toContain(name);
    }
    expect(ci).toContain('npm audit');
  });

  it('cannot write, has no secrets, and does not run on privileged triggers', () => {
    expect(ci).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(ci.match(/permissions:/g)).toHaveLength(1);
    expect(ci).not.toMatch(/secrets\.|GITHUB_TOKEN|pull_request_target|workflow_run|: write/);
    const checkouts = ci.match(/actions\/checkout@/g)?.length;
    expect(ci.match(/persist-credentials: false/g)).toHaveLength(checkouts ?? -1);
  });

  it('pins every action to a commit, with the version it stands for', () => {
    const uses = ci.split('\n').filter((line) => line.includes('uses:'));
    expect(uses.length).toBeGreaterThan(5);
    for (const line of uses) {
      expect(line).toMatch(/uses: actions\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
  });

  it('installs from the lock file without running package scripts', () => {
    const installs = ci.split('\n').filter((line) => /npm (?:ci|i|install)\b/.test(line));
    for (const line of installs) expect(line).toContain('npm ci --ignore-scripts');
  });

  it('never puts outside text into a command', () => {
    const commands = ci.split('\n').filter((line) => line.includes('run:'));
    for (const line of commands) expect(line).not.toContain('${{');
  });

  it('gives every job a time limit', () => {
    const jobs = ci.match(/^ {4}runs-on:/gm)?.length;
    expect(ci.match(/^ {4}timeout-minutes:/gm)).toHaveLength(jobs ?? -1);
  });
});
