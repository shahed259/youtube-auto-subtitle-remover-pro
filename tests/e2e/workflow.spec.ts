import { expect, test } from './fixtures';
import {
  button,
  download,
  expectHalted,
  expectNoNewBatch,
  finishSimulation,
  nav,
  openDiagnostics,
  report,
  settled,
} from './helpers';

interface TrackRow {
  video_id: string;
  track_ref: string;
  language: string;
  label: string;
  verdict: 'ASR' | 'MANUAL' | 'UNKNOWN';
  simulated_removal_at: string | null;
}
interface SimulationRow {
  video_id: string;
  track_ref: string;
  result: string;
  verified: boolean;
}

/** What a track is, without when it was looked at. */
const identity = (rows: TrackRow[], verdict: TrackRow['verdict']) =>
  rows
    .filter((row) => row.verdict === verdict)
    .map((row) => [row.video_id, row.track_ref, row.language, row.label].join('|'))
    .sort();

test('the complete mock workflow, from loading to a verified restart', async ({
  ext,
  restartBrowser,
}) => {
  test.setTimeout(600_000);
  let { panel } = ext;
  const step = test.step;

  await step('load 2,500 videos and audit them', async () => {
    await button(panel, 'Load demo data').click();
    await expect(panel.getByText('2,500 videos, none inspected yet')).toBeVisible();
    await button(panel, 'Audit 2,500 videos').click();
    await expect(panel.getByText('Audit complete')).toBeVisible({ timeout: 90_000 });
    await expect(
      panel.getByText('Tracks found: 1,893 automatic, 1,034 manual, 192 unknown.'),
    ).toBeVisible();
  });

  const before = await step('every track is classified', async () => {
    const { rows } = await report<TrackRow>(panel, 'Subtitle tracks');
    expect(rows).toHaveLength(1_893 + 1_034 + 192);
    return rows;
  });

  await step('approve and start a simulated removal of Bangla', async () => {
    await nav(panel, 'Jobs');
    const boxes = panel.getByRole('group', { name: 'Automatic tracks to include' });
    await expect(boxes).toBeVisible();
    for (const box of await boxes.getByRole('checkbox').all()) {
      const label = (await box.locator('xpath=..').textContent()) ?? '';
      await box.setChecked(label.startsWith('Bangla'));
    }
    await panel.getByLabel(/^I approve simulating removal of 791 automatic tracks/).check();
    await button(panel, 'Start simulation').click();
    await expect.poll(() => settled(panel)).toBeGreaterThan(5);
  });

  await step('pause holds still, resume continues', async () => {
    await button(panel, 'Pause').click();
    await expect(panel.getByText('Paused by you.')).toBeVisible();
    const record = await expectHalted(panel, 1);
    const paused = await settled(panel);
    await panel.waitForTimeout(800);
    await expectNoNewBatch(panel, record);
    await button(panel, 'Resume').click();
    await expect.poll(() => settled(panel)).toBeGreaterThan(paused);
  });

  await step('emergency stop halts at once and stays on until released', async () => {
    await button(panel, 'Stop').click();
    await expect(panel.getByText('Emergency stop is engaged.')).toBeVisible();
    const record = await expectHalted(panel, 1);
    const halted = await settled(panel);
    await panel.waitForTimeout(800);
    await expectNoNewBatch(panel, record);
    await button(panel, 'Release').click();
    await button(panel, 'Confirm release').click();
    await expect(panel.getByText('Emergency stop is engaged.')).toBeHidden();
    await panel.waitForTimeout(500);
    await expectNoNewBatch(panel, record); // Releasing resumes nothing.
    if (await button(panel, 'Check results').isVisible()) {
      await button(panel, 'Check results').click();
    }
    await button(panel, 'Resume').click();
    await expect.poll(() => settled(panel)).toBeGreaterThan(halted);
  });

  // Restarted in the middle of a removal, not only once everything is quiet.
  await step('a browser restart in the middle loses nothing', async () => {
    ({ panel } = await restartBrowser());
    await nav(panel, 'Jobs');
    await expect(panel.getByText('Removal simulation paused')).toBeVisible();
    const record = await expectHalted(panel, 1);
    await panel.waitForTimeout(800);
    await expectNoNewBatch(panel, record);
    if (await button(panel, 'Check results').isVisible()) {
      await button(panel, 'Check results').click();
    }
    await button(panel, 'Resume').click();
    await finishSimulation(panel);
  });

  const simulated = await step('only confirmed automatic Bangla tracks were touched', async () => {
    const { rows } = await report<SimulationRow>(panel, 'Simulated removals');
    expect(rows).toHaveLength(791);
    const kind = new Map(before.map((row) => [row.track_ref, row]));
    for (const row of rows) {
      expect(kind.get(row.track_ref)).toMatchObject({ verdict: 'ASR', language: 'bn' });
      expect(row.verified).toBe(row.result === 'simulated-removal-verified');
    }
    return rows;
  });
  const removed = simulated.filter((row) => row.verified).map((row) => row.track_ref);

  const saved = await step('export CSV and JSON', async () => {
    await nav(panel, 'Reports');
    const csv = await download(panel, 'Simulated removals as CSV');
    expect(csv.name).toMatch(/^DEMO_simulation_.*\.csv$/);
    expect(csv.text.trimEnd().split('\r\n')).toHaveLength(792);
    const history = await report<{ event: string }>(panel, 'Operation history');
    const count = (event: string) => history.rows.filter((row) => row.event === event).length;
    // Every removal that was verified was first recorded as started.
    expect(count('write-started')).toBeGreaterThanOrEqual(removed.length);
    expect(count('removed-verified')).toBeLessThanOrEqual(removed.length);
    expect(count('job-completed')).toBe(2);
    return { tracks: await report<TrackRow>(panel, 'Subtitle tracks'), simulated, history };
  });

  await step('restart the browser: everything stored is identical', async () => {
    ({ panel } = await restartBrowser());
    await expect(panel.getByText('2,492 of 2,500 videos inspected. Audit finished.')).toBeVisible();
    expect((await report<TrackRow>(panel, 'Subtitle tracks')).rows).toEqual(saved.tracks.rows);
    expect((await report<SimulationRow>(panel, 'Simulated removals')).rows).toEqual(simulated);
    expect((await report(panel, 'Operation history')).rows).toEqual(saved.history.rows);
  });

  await step('a fresh audit proves manual and unknown tracks are untouched', async () => {
    await nav(panel, 'Jobs');
    await button(panel, 'Audit all again').click();
    const automatic = (1_893 - removed.length).toLocaleString('en-US');
    await expect(
      panel.getByText(`Tracks found: ${automatic} automatic, 1,034 manual, 192 unknown.`),
    ).toBeVisible({ timeout: 90_000 });
    await expect(panel.getByText('Audit running')).toBeHidden();
    const { rows } = await report<TrackRow>(panel, 'Subtitle tracks');
    expect(identity(rows, 'MANUAL')).toEqual(identity(before, 'MANUAL'));
    expect(identity(rows, 'UNKNOWN')).toEqual(identity(before, 'UNKNOWN'));
    const gone = new Set(removed);
    const remaining = before.filter((row) => !gone.has(row.track_ref));
    expect(identity(rows, 'ASR')).toEqual(identity(remaining, 'ASR'));
  });

  await step('stored data is sound', async () => {
    await openDiagnostics(panel, 'Stored data');
    await button(panel, 'Check now').click();
    await expect(panel.getByText('No problems found')).toBeVisible({ timeout: 30_000 });
  });
});
