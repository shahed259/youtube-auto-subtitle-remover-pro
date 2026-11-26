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

  const approved = await step('approve and start a simulated removal of Bangla', async () => {
    await nav(panel, 'Jobs');
    const boxes = panel.getByRole('group', { name: 'Tracks to include, of every kind' });
    await expect(boxes).toBeVisible();
    for (const box of await boxes.getByRole('checkbox').all()) {
      const label = (await box.locator('xpath=..').textContent()) ?? '';
      await box.setChecked(label.startsWith('Bangla'));
    }
    // Every kind is included, and the person is told how many of each.
    const consent = panel.getByLabel(/^I approve simulating removal of/);
    const text = (await consent.locator('xpath=..').textContent()) ?? '';
    const numbers =
      /of ([\d,]+) tracks in [\d,]+ demo videos: ([\d,]+) automatic, ([\d,]+) uploaded, ([\d,]+) unidentified/
        .exec(text)
        ?.slice(1)
        .map((n) => Number(n.replaceAll(',', '')));
    if (!numbers) throw new Error(`Unexpected approval: ${text}`);
    const [tracks = 0, asr = 0, manual = 0, unknown = 0] = numbers;
    expect(asr + manual + unknown).toBe(tracks);
    expect(asr).toBeGreaterThan(700);
    expect(manual).toBeGreaterThan(30);
    await consent.check();
    await button(panel, 'Start simulation').click();
    await expect.poll(() => settled(panel)).toBeGreaterThan(5);
    return tracks;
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

  const simulated = await step(
    'only the approved Bangla tracks, of every kind, were touched',
    async () => {
      const { rows } = await report<SimulationRow>(panel, 'Simulated removals');
      expect(rows).toHaveLength(approved);
      const kind = new Map(before.map((row) => [row.track_ref, row]));
      for (const row of rows) {
        expect(kind.get(row.track_ref)).toMatchObject({ language: 'bn' });
        expect(row.verified).toBe(row.result === 'simulated-removal-verified');
      }
      const verdicts = new Set(rows.map((row) => kind.get(row.track_ref)?.verdict));
      expect([...verdicts].sort()).toEqual(['ASR', 'MANUAL']);
      return rows;
    },
  );
  const removed = simulated.filter((row) => row.verified).map((row) => row.track_ref);

  const saved = await step('export CSV and JSON', async () => {
    await nav(panel, 'Reports');
    const csv = await download(panel, 'Simulated removals as CSV');
    expect(csv.name).toMatch(/^DEMO_simulation_.*\.csv$/);
    expect(csv.text.trimEnd().split('\r\n')).toHaveLength(approved + 1);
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

  await step(
    'a fresh audit finds exactly the removed tracks gone, and every other one intact',
    async () => {
      await nav(panel, 'Jobs');
      await button(panel, 'Audit all again').click();
      const gone = new Set(removed);
      const remaining = before.filter((row) => !gone.has(row.track_ref));
      const count = (verdict: string) =>
        remaining.filter((row) => row.verdict === verdict).length.toLocaleString('en-US');
      await expect(
        panel.getByText(
          `Tracks found: ${count('ASR')} automatic, ${count('MANUAL')} manual, ${count('UNKNOWN')} unknown.`,
        ),
      ).toBeVisible({ timeout: 90_000 });
      await expect(panel.getByText('Audit running')).toBeHidden();
      const { rows } = await report<TrackRow>(panel, 'Subtitle tracks');
      for (const verdict of ['ASR', 'MANUAL', 'UNKNOWN'] as const) {
        expect(identity(rows, verdict)).toEqual(identity(remaining, verdict));
      }
    },
  );

  await step('stored data is sound', async () => {
    await openDiagnostics(panel, 'Stored data');
    await button(panel, 'Check now').click();
    await expect(panel.getByText('No problems found')).toBeVisible({ timeout: 30_000 });
  });
});
