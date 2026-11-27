import type { Page } from '@playwright/test';
import { expect, test } from '../e2e/fixtures';
import { button, download, finishSimulation, nav, openDiagnostics } from '../e2e/helpers';

/**
 * Measures the production build in a real browser with far more videos than the channel has. Limits
 * are several times what was measured, so only a real change trips them.
 */
async function measured<T>(name: string, limitMs: number, work: () => Promise<T>): Promise<T> {
  const start = Date.now();
  const value = await work();
  const ms = Date.now() - start;
  console.log(`  ${name}: ${ms} ms (limit ${limitMs})`);
  test.info().annotations.push({ type: 'measured', description: `${name}: ${ms} ms` });
  expect(ms, name).toBeLessThan(limitMs);
  return value;
}

const load = (panel: Page, count: number) =>
  panel.evaluate(
    (n): Promise<unknown> => chrome.runtime.sendMessage({ type: 'demo.load', count: n }),
    count,
  );

/** Longest gap between frames while something runs. */
async function longestFrame(panel: Page, ms: number): Promise<number> {
  return panel.evaluate(
    (duration) =>
      new Promise<number>((done) => {
        let last = performance.now();
        let longest = 0;
        const end = last + duration;
        const frame = (now: number) => {
          longest = Math.max(longest, now - last);
          last = now;
          if (now < end) requestAnimationFrame(frame);
          else done(Math.round(longest));
        };
        requestAnimationFrame(frame);
      }),
    ms,
  );
}

async function auditAll(panel: Page, count: number): Promise<number> {
  const start = Date.now();
  await button(panel, `Audit ${count.toLocaleString('en-US')} videos`).click();
  await expect(panel.getByText('Audit complete')).toBeVisible({ timeout: 400_000 });
  return Date.now() - start;
}

test('10,000 videos: load, audit, browse, export, simulate, restart', async ({
  ext,
  restartBrowser,
}) => {
  let { panel } = ext;
  await measured('load 10,000 videos', 20_000, () => load(panel, 10_000));
  await expect(panel.getByText('10,000 videos, none inspected yet')).toBeVisible();

  const audit = auditAll(panel, 10_000);
  await expect(panel.getByRole('progressbar')).toBeVisible();
  const frame = await longestFrame(panel, 5_000);
  console.log(`  longest frame while auditing: ${frame} ms`);
  expect(frame).toBeLessThan(1_000);
  await measured('audit 10,000 videos', 360_000, () => audit);

  await nav(panel, 'Videos');
  await measured('open the video list', 5_000, () =>
    expect(panel.getByText('10,000 of 10,000 videos')).toBeVisible(),
  );
  expect(await panel.getByRole('listitem').count()).toBeLessThan(60);
  await measured('search', 3_000, async () => {
    await panel.getByRole('searchbox').fill('mock:video-009999');
    await expect(panel.getByText('1 of 10,000 videos')).toBeVisible();
  });
  await nav(panel, 'Review');
  await measured('open the review queue', 5_000, () =>
    expect(panel.getByText(/videos to review/)).toBeVisible(),
  );
  await nav(panel, 'Reports');
  for (const name of [
    'Audit report as CSV',
    'Subtitle tracks as JSON',
    'Operation history as CSV',
  ]) {
    await measured(name, 15_000, () => download(panel, name));
  }
  await nav(panel, 'Jobs');
  await measured('plan a removal', 10_000, () =>
    expect(panel.getByRole('group', { name: 'Tracks to include, of every kind' })).toBeVisible(),
  );
  await panel.getByLabel(/^I approve simulating removal/).check();
  await measured('create a simulation', 20_000, async () => {
    await button(panel, 'Start simulation').click();
    await expect(panel.getByText('Removal simulation running')).toBeVisible({ timeout: 20_000 });
  });
  await panel.waitForTimeout(5_000);

  await measured('restart mid-simulation and recover', 30_000, async () => {
    ({ panel } = await restartBrowser());
    await nav(panel, 'Jobs');
    await expect(panel.getByText('Removal simulation paused')).toBeVisible();
  });
  await button(panel, 'Cancel').click();
  await button(panel, 'Cancel job').click();
  await expect(panel.getByText('Removal simulation cancelled').first()).toBeVisible();
  await openDiagnostics(panel, 'Stored data');
  await measured('check every stored record', 30_000, async () => {
    await button(panel, 'Check now').click();
    await expect(panel.getByText('No problems found')).toBeVisible({ timeout: 30_000 });
  });
});

test('time grows in proportion to the number of videos', async ({ ext }) => {
  const { panel } = ext;
  const perVideo: number[] = [];
  for (const count of [2_000, 8_000]) {
    await load(panel, count);
    const ms = await auditAll(panel, count);
    perVideo.push(ms / count);
    console.log(`  audit ${count}: ${ms} ms, ${(ms / count).toFixed(2)} ms per video`);
    await nav(panel, 'Overview');
  }
  const [small = 0, large = 0] = perVideo;
  // Four times the videos may cost at most 2.5 times as much each.
  expect(large / small).toBeLessThan(2.5);
});

test('a simulation of every track of 2,500 videos keeps its pace', async ({ ext }) => {
  // About 2,900 tracks of every kind since 26 November 2026, where 300 s were allowed for 1,700 automatic ones.
  test.setTimeout(900_000);
  const { panel } = ext;
  await load(panel, 2_500);
  await auditAll(panel, 2_500);
  await nav(panel, 'Jobs');
  await panel.getByLabel(/^I approve simulating removal/).check();
  await measured('simulate every track of 2,500 videos, of every kind', 500_000, async () => {
    await button(panel, 'Start simulation').click();
    await finishSimulation(panel);
  });
});

test('a work list of 10,000 real-video IDs: import, dashboard, search, report, backup', async ({
  ext,
}) => {
  test.setTimeout(300_000);
  const { panel } = ext;
  const ID = (n: number) => `made-up${String(n).padStart(4, '0')}`;
  const lines = ['Video URL'];
  for (let i = 0; i < 10_000; i += 1) lines.push(`https://www.youtube.com/watch?v=${ID(i)}`);
  for (let i = 0; i < 100; i += 1) lines.push(ID(i));
  for (let i = 0; i < 25; i += 1) lines.push(`broken${String(i).padStart(3, '0')}x`);

  await nav(panel, 'Overview');
  await button(panel, 'Open work list').click();
  await measured('read and check a 10,125-row file', 15_000, async () => {
    await panel.getByLabel('List (.csv, .txt)').setInputFiles({
      name: 'list.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(lines.join('\r\n')),
    });
    await expect(
      panel.getByText(
        '10,000 videos found, 100 repeated, 0 already on the list, 26 other cells left out.',
      ),
    ).toBeVisible({ timeout: 15_000 });
  });
  await expect(panel.getByText(/^25 cells look like a broken video ID/)).toBeVisible();
  await panel.getByRole('checkbox', { name: /I compared made-up/ }).check();
  await measured('add 10,000 videos and show the dashboard', 30_000, async () => {
    await button(panel, 'Add 10,000 videos').click();
    await expect(panel.getByText('0 of 10,000 videos checked')).toBeVisible({ timeout: 30_000 });
  });
  await measured('find one video', 5_000, async () => {
    await panel.getByLabel('Find a video ID').fill(ID(9_999));
    await expect(panel.getByText('1 video', { exact: true })).toBeVisible();
  });
  const report = await measured('save the report as JSON', 15_000, async () => {
    await button(panel, 'Save report as JSON').click();
    await panel.getByRole('checkbox', { name: /names my videos/ }).check();
    return download(panel, 'Save file');
  });
  expect((JSON.parse(report.text) as { videos: unknown[] }).videos).toHaveLength(10_000);
  const backup = await measured('save a backup', 15_000, async () => {
    await button(panel, 'Save backup').click();
    await panel.getByRole('checkbox', { name: /names my videos/ }).check();
    return download(panel, 'Save file');
  });
  await measured('put the backup back over the same list', 30_000, async () => {
    await panel.getByLabel('Backup (.json)').setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backup.text),
    });
    await expect(panel.getByText(/^Backup put back: 0 notes added or updated/)).toBeVisible({
      timeout: 30_000,
    });
  });
  await expect(panel.getByText('0 of 10,000 videos checked')).toBeVisible();
  expect(ext.problems).toEqual([]);
});
