import type { Page } from '@playwright/test';
import { expect, killWorker, test } from './fixtures';
import { expectHalted, expectNoNewBatch } from './helpers';

const tab = (page: Page, name: string) =>
  (name === 'Settings' ? page : page.getByRole('navigation', { name: 'Main' })).getByRole(
    'button',
    {
      name,
      exact: true,
    },
  );
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const settled = async (page: Page) =>
  Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'));

async function startAudit(panel: Page) {
  await button(panel, 'Load demo data').click();
  await button(panel, 'Audit 2,500 videos').click();
  await expect(panel.getByRole('progressbar')).toBeVisible();
  await expect.poll(() => settled(panel)).toBeGreaterThan(0);
}

async function finish(panel: Page) {
  await expect(panel.getByText('Audit complete').first()).toBeVisible({
    timeout: 60_000,
  });
}

/** Videos an audit hands out at a time. */
const AUDIT_BATCH = 50;

test.describe.configure({ timeout: 120_000 });

test('audits the whole demo channel, retries failures, and explains every verdict', async ({
  ext,
}) => {
  const { panel } = ext;
  await startAudit(panel);
  const started = Date.now();
  await finish(panel);
  test.info().annotations.push({
    type: 'measured',
    description: `2,500-video audit finished in ${Date.now() - started} ms`,
  });

  // The demo includes videos that always fail; retrying must not disturb the rest.
  const retry = button(panel, /^Retry \d+ failures?$/);
  await expect(retry).toBeVisible();
  await retry.click();
  await finish(panel);
  await expect(retry).toBeVisible();

  await tab(panel, 'Overview').click();
  await expect(panel.getByText(/videos have subtitles of some kind/)).toBeVisible();
  await expect(panel.getByText('2,492 of 2,500 videos inspected. Audit finished.')).toBeVisible();

  await tab(panel, 'Videos').click();
  await panel.getByRole('combobox').selectOption('mixed');
  await panel.getByRole('listitem').first().getByRole('button').click();
  await expect(panel.getByText('Manual', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText('YouTube reports this track as speech recognition.')).toBeVisible();
  await button(panel, 'All videos').click();

  await panel.getByRole('combobox').selectOption('review');
  await panel.getByRole('listitem').first().getByRole('button').click();
  await expect(panel.getByText('Kind unknown').first()).toBeVisible();
  await expect(panel.getByText('Removal locked')).toBeHidden();
  expect(ext.problems).toEqual([]);
});

test('pauses, resumes and cancels', async ({ ext }) => {
  const { panel } = ext;
  await startAudit(panel);
  await button(panel, 'Pause').click();
  await expect(panel.getByText('Paused by you.')).toBeVisible();
  const halted = await expectHalted(panel, AUDIT_BATCH);
  const paused = await settled(panel);
  expect(paused).toBeLessThan(2_500);
  await panel.waitForTimeout(1_000); // Only gives a mistake time to show; nothing depends on it.
  await expectNoNewBatch(panel, halted);

  await button(panel, 'Resume').click();
  await expect.poll(() => settled(panel)).toBeGreaterThan(paused);

  await button(panel, 'Cancel').click();
  await expect(panel.getByText(/cannot be continued/)).toBeVisible();
  await button(panel, 'Cancel job').click();
  await expect(panel.getByText('Audit cancelled').first()).toBeVisible();
  await expect(panel.getByText('Start an audit')).toBeVisible();
});

test('emergency stop halts a running audit until released and resumed', async ({ ext }) => {
  const { panel } = ext;
  await startAudit(panel);
  await panel.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(panel.getByText(/Halted by the emergency stop/)).toBeVisible();
  await expect(button(panel, 'Resume')).toBeDisabled();
  const halted = await expectHalted(panel, AUDIT_BATCH);
  await panel.waitForTimeout(800);
  await expectNoNewBatch(panel, halted);

  await button(panel, 'Release').click();
  await button(panel, 'Confirm release').click();
  await panel.waitForTimeout(800);
  await expectNoNewBatch(panel, halted); // Releasing resumes nothing.
  await button(panel, 'Resume').click();
  await finish(panel);
});

test('a killed service worker is noticed, loses nothing, and can resume', async ({ ext }) => {
  const { panel } = ext;
  await startAudit(panel);
  await killWorker(ext);
  // No reload and no click: the panel itself must notice.
  await expect(panel.getByText(/Nothing was lost; resume when ready/)).toBeVisible({
    timeout: 15_000,
  });
  const before = await settled(panel);
  expect(before).toBeLessThan(2_500);
  await button(panel, 'Resume').click();
  await expect.poll(() => settled(panel)).toBeGreaterThan(before);
  await finish(panel);
  expect(ext.problems).toEqual([]);
});

test('a job survives closing and reopening the browser', async ({ ext, restartBrowser }) => {
  await startAudit(ext.panel);
  const { panel } = await restartBrowser();
  await tab(panel, 'Jobs').click();
  await expect(panel.getByText(/Nothing was lost; resume when ready/)).toBeVisible();
  const held = await expectHalted(panel, AUDIT_BATCH);
  const before = await settled(panel);
  expect(before).toBeGreaterThan(0);
  expect(before).toBeLessThan(2_500);

  // Nothing resumes by itself.
  await panel.waitForTimeout(1_000);
  await expectNoNewBatch(panel, held);
  await button(panel, 'Resume').click();
  await finish(panel);
});

test('demo data is protected while a job is unfinished', async ({ ext }) => {
  const { panel } = ext;
  await startAudit(panel);
  await button(panel, 'Pause').click();
  await expect(panel.getByText('Paused by you.')).toBeVisible();
  await tab(panel, 'Settings').click();
  await expect(button(panel, 'Load demo data')).toBeDisabled();
  await expect(button(panel, 'Remove demo data')).toBeDisabled();
});

test('stays responsive with the video list open during an audit', async ({ ext }) => {
  const { panel } = ext;
  await startAudit(panel);
  await tab(panel, 'Videos').click();
  await expect(panel.getByText('2,500 of 2,500 videos')).toBeVisible();
  const worst = await panel.evaluate(
    () =>
      new Promise<number>((done) => {
        let last = performance.now();
        let longest = 0;
        const end = last + 4_000;
        const frame = (now: number) => {
          longest = Math.max(longest, now - last);
          last = now;
          if (now < end) requestAnimationFrame(frame);
          else done(longest);
        };
        requestAnimationFrame(frame);
      }),
  );
  test.info().annotations.push({
    type: 'measured',
    description: `longest frame during audit: ${Math.round(worst)} ms`,
  });
  expect(worst).toBeLessThan(500);
});
