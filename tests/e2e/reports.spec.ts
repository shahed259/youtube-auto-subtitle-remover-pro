import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, killWorker, test, type Extension } from './fixtures';
import { expectHalted, expectNoNewBatch } from './helpers';

const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const settled = async (page: Page) =>
  Number(await page.getByRole('progressbar').first().getAttribute('aria-valuenow'));

async function audit({ panel }: Extension) {
  await button(panel, 'Load demo data').click();
  await button(panel, 'Audit 2,500 videos').click();
  await expect(panel.getByText('Audit complete')).toBeVisible({ timeout: 60_000 });
}

async function startSimulation(panel: Page, languages: string[]) {
  await nav(panel, 'Jobs');
  const boxes = panel.getByRole('group', { name: 'Tracks to include, of every kind' });
  await expect(boxes).toBeVisible();
  for (const box of await boxes.getByRole('checkbox').all()) {
    const label = (await box.locator('xpath=..').textContent()) ?? '';
    await box.setChecked(languages.some((language) => label.startsWith(language)));
  }
  await expect(button(panel, 'Start simulation')).toBeDisabled();
  await panel.setViewportSize({ width: 360, height: 1_700 });
  await panel.screenshot({ path: 'test-results/shots/sim-plan.png' });
  await panel.setViewportSize({ width: 360, height: 800 });
  await panel.getByLabel(/^I approve simulating removal/).check();
  await button(panel, 'Start simulation').click();
  await expect(panel.getByText('Removal simulation running')).toBeVisible();
}

async function download(panel: Page, name: string) {
  const [file] = await Promise.all([panel.waitForEvent('download'), button(panel, name).click()]);
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') };
}

test.describe.configure({ timeout: 240_000 });

test('says plainly what a finished audit found, including its failures', async ({ ext }) => {
  const { panel } = ext;
  await audit(ext);
  await expect(panel.getByText('Demo data. Invented videos, nothing from YouTube.')).toBeVisible();
  await expect(panel.getByText(/not inspected yet/i)).toBeHidden();
  await expect(panel.getByText('8 failures', { exact: true })).toBeVisible();
  await expect(
    panel.getByText('Tracks found: 1,893 automatic, 1,034 manual, 192 unknown.'),
  ).toBeVisible();
  await expect(panel.getByText('8 videos could not be inspected')).toBeVisible();
  await expect(panel.getByText('Retrying rarely helps', { exact: true })).toBeVisible();
  await expect(panel.getByText(/built to fail every time/)).toBeVisible();

  await nav(panel, 'Overview');
  await expect(panel.getByText('2,492 of 2,500 videos inspected. Audit finished.')).toBeVisible();
  await expect(panel.getByText('1,893')).toBeVisible();

  await nav(panel, 'Videos');
  await panel.getByRole('combobox').selectOption('failed');
  await expect(panel.getByText('8 of 2,500 videos')).toBeVisible();
  await panel.getByRole('combobox').selectOption('not-inspected');
  await expect(panel.getByText('0 of 2,500 videos')).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('review queue groups videos by reason and opens them', async ({ ext }) => {
  const { panel } = ext;
  await audit(ext);
  await nav(panel, 'Review');
  await expect(panel.getByText('192 videos to review')).toBeVisible();
  await panel.getByRole('listitem').first().getByRole('button').click();
  await panel.getByRole('listitem').first().getByRole('button').click();
  await expect(panel.getByText('Kind unknown').first()).toBeVisible();
  await button(panel, 'All videos').click();
  await button(panel, 'All reasons').click();
  await button(panel, 'Re-check 192 videos').click();
  await expect.poll(() => settled(panel), { timeout: 30_000 }).toBe(192);
  await nav(panel, 'Review');
  await expect(panel.getByText('192 videos to review')).toBeVisible();
});

test('exports every report as CSV and JSON files that say DEMO', async ({ ext }) => {
  const { panel } = ext;
  await audit(ext);
  await nav(panel, 'Reports');

  const audited = await download(panel, 'Audit report as CSV');
  expect(audited.name).toMatch(/^DEMO_audit_[\dTZ-]+\.csv$/);
  expect(audited.text.trimEnd().split('\r\n')).toHaveLength(2_501);

  const failed = await download(panel, 'Failed videos as CSV');
  expect(failed.text.trimEnd().split('\r\n')).toHaveLength(9);

  const review = JSON.parse((await download(panel, 'Review queue as JSON')).text) as {
    source: string;
    notice: string;
    summary: Record<string, unknown>;
    rows: unknown[];
  };
  expect(review).toMatchObject({ source: 'mock', summary: { review_videos: 192 } });
  expect(review.notice).toContain('Demo data');

  for (const name of ['Subtitle tracks', 'Operation history']) {
    expect((await download(panel, `${name} as JSON`)).name).toMatch(/^DEMO_/);
  }
  // An empty report is refused rather than saved as if it meant something.
  await button(panel, 'Simulated removals as CSV').click();
  await expect(panel.getByText(/has no rows yet, so nothing was saved/)).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('simulates removal, checks uncertain results, and reports only what was verified', async ({
  ext,
}) => {
  const { panel } = ext;
  await audit(ext);
  await nav(panel, 'Reports');
  const tracks = JSON.parse((await download(panel, 'Subtitle tracks as JSON')).text) as {
    rows: { track_ref: string; verdict: 'ASR' | 'MANUAL' | 'UNKNOWN' }[];
  };
  const verdictOf = new Map(tracks.rows.map((row) => [row.track_ref, row.verdict]));
  await startSimulation(panel, ['Bangla']);
  const started = Date.now();
  for (;;) {
    const complete = panel.getByText('Removal simulation complete');
    const check = button(panel, 'Check results');
    await expect(complete.or(check).first()).toBeVisible({ timeout: 120_000 });
    if (await complete.isVisible()) break;
    await expect(panel.getByText(/Some outcomes are uncertain/)).toBeVisible();
    await expect(panel.getByText('Outcome unknown.').first()).toBeVisible();
    await expect(panel.getByText(/Usually temporary|Retry\./)).toBeHidden();
    await panel.screenshot({ path: 'test-results/shots/sim-uncertain.png' });
    await check.click();
    await button(panel, 'Resume').click();
    await expect(panel.getByText('Removal simulation running')).toBeVisible();
  }
  await panel.screenshot({ path: 'test-results/shots/sim-done.png' });
  test.info().annotations.push({ type: 'measured', description: `${Date.now() - started} ms` });

  await nav(panel, 'Reports');
  const report = JSON.parse((await download(panel, 'Simulated removals as JSON')).text) as {
    rows: { result: string; verified: boolean; track_ref: string }[];
  };
  const verified = report.rows.filter((row) => row.verified);
  expect(verified.length).toBeGreaterThan(500);
  expect(verified.every((row) => row.result === 'simulated-removal-verified')).toBe(true);

  // The next audit finds exactly as many fewer tracks of each kind as were verified removed.
  const removedOf = (verdict: string) =>
    verified.filter((row) => verdictOf.get(row.track_ref) === verdict).length;
  expect(removedOf('MANUAL')).toBeGreaterThan(0);
  await nav(panel, 'Jobs');
  await button(panel, 'Audit all again').click();
  const left = (total: number, verdict: string) =>
    (total - removedOf(verdict)).toLocaleString('en-US');
  await expect(
    panel.getByText(
      `Tracks found: ${left(1_893, 'ASR')} automatic, ${left(1_034, 'MANUAL')} manual, ${left(192, 'UNKNOWN')} unknown.`,
    ),
  ).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByText('Audit running')).toBeHidden();
  expect(ext.problems).toEqual([]);
});

test('a simulation can be paused, stopped, interrupted and cancelled safely', async ({ ext }) => {
  const { panel } = ext;
  await audit(ext);
  await startSimulation(panel, ['Bangla', 'English']);
  await expect.poll(() => settled(panel)).toBeGreaterThan(5);

  await button(panel, 'Pause').click();
  await expect(panel.getByText('Paused by you.')).toBeVisible();
  await expectHalted(panel, 1);
  await button(panel, 'Resume').click();
  await expect(panel.getByText('Removal simulation running')).toBeVisible();

  await button(panel, 'Stop').click();
  await expect(panel.getByText('Emergency stop is engaged.')).toBeVisible();
  const record = await expectHalted(panel, 1);
  const halted = await settled(panel);
  await panel.waitForTimeout(700);
  await expectNoNewBatch(panel, record);
  await button(panel, 'Release').click();
  await button(panel, 'Confirm release').click();
  // If the stop landed mid-removal the item is uncertain and must be checked first.
  if (await button(panel, 'Check results').isVisible()) {
    await button(panel, 'Check results').click();
  }
  await button(panel, 'Resume').click();
  await expect.poll(() => settled(panel)).toBeGreaterThan(halted);

  await killWorker(ext);
  await expect(panel.getByText('Removal simulation paused')).toBeVisible({ timeout: 15_000 });
  await button(panel, 'Cancel').click();
  await button(panel, 'Cancel job').click();
  await expect(panel.getByText('Removal simulation cancelled').first()).toBeVisible();
});
