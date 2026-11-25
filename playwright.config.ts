import { defineConfig } from '@playwright/test';

export default defineConfig({
  timeout: 45_000,
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  reporter: [['list']],
  projects: [
    { name: 'e2e', testDir: 'tests/e2e' },
    { name: 'perf', testDir: 'tests/perf', timeout: 600_000 },
  ],
});
