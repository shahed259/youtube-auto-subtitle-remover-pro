import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './fixtures';
import { button, download, nav, openDiagnostics } from './helpers';

/** Invented IDs and blank stand-in pages: shows the tool, and nothing about YouTube. */
// The panel is a tab here, and Chrome slows down tabs that are not in front. A side panel always shows.
const SLOW = 180_000;
const ID = (n: number) => `made-up${String(n).padStart(4, '0')}`;
const HTML = '<!doctype html><html><head></head><body>stand-in</body></html>';

async function standIn(ext: Extension): Promise<Page> {
  await ext.context.route('https://studio.youtube.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: HTML }),
  );
  const studio = await ext.context.newPage();
  await studio.bringToFront();
  return studio;
}
const open = (studio: Page, n: number) =>
  studio.goto(`https://studio.youtube.com/video/${ID(n)}/made-up-page`);
const openList = async (panel: Page) => {
  await nav(panel, 'Overview');
  await button(panel, 'Open work list').click();
};
const listFile = (text: string) => ({
  name: 'list.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(text),
});
const choose = (panel: Page, text: string) =>
  panel.getByLabel('List (.csv, .txt)').setInputFiles(listFile(text));

const compare = (panel: Page) =>
  panel.getByRole('checkbox', { name: /I compared made-up/ }).check();

async function addTrack(panel: Page, n: number, language: string, kind: string) {
  await button(panel, 'Add a track').click();
  const row = panel.getByRole('group', { name: `Track ${n}` });
  await row.getByLabel('Language code').fill(language);
  await row.getByLabel('Kind').selectOption({ label: kind });
}

async function note(
  panel: Page,
  finding: string,
  basis: string,
  tracks: readonly (readonly [string, string])[] = [],
) {
  await panel.getByRole('radio', { name: finding, exact: true }).check();
  for (const [i, [language, kind]] of tracks.entries()) {
    await addTrack(panel, i + 1, language, kind);
  }
  await panel.getByLabel(/^Kind known how/).selectOption({ label: basis });
  await button(panel, 'Save and next').click();
}

test('a list is added, worked through by hand, saved and put back', async ({ ext }) => {
  test.setTimeout(SLOW);
  const { panel } = ext;
  await openList(panel);
  const header = 'Thing,Words,Number';
  await choose(
    panel,
    [header, `${ID(1)},programming,5`, `${ID(2)},x,6`, `${ID(1)},y,7`, 'Total,,18'].join('\n'),
  );
  // Two columns could be it, so neither is taken before the user says which.
  await expect(panel.getByText('Choose the column that holds your videos.')).toBeVisible();
  await expect(button(panel, /^Add \d/)).toHaveCount(0);
  await expect(panel.getByRole('radio', { name: /^Number/ })).toBeDisabled();
  await panel.getByRole('radio', { name: /^Thing/ }).check();
  await expect(
    panel.getByText('2 videos found, 1 repeated, 0 already on the list, 2 other cells left out.'),
  ).toBeVisible();
  await expect(button(panel, 'Add 2 videos')).toBeDisabled();
  await compare(panel);
  await button(panel, 'Add 2 videos').click();
  await expect(panel.getByText('0 of 2 videos checked')).toBeVisible();

  // No link is offered before the user has shown which kind of page to open.
  await expect(panel.getByRole('link', { name: 'Open in Studio' })).toHaveCount(0);
  const studio = await standIn(ext);
  await open(studio, 2);
  await expect(panel.getByText('Video 2 of 2')).toBeVisible();
  await button(panel, 'Use the page in front').click();
  await expect(panel.getByRole('link', { name: 'Open in Studio' })).toHaveAttribute(
    'href',
    `https://studio.youtube.com/video/${ID(2)}/made-up-page`,
  );
  await expect(panel.getByText('This video is open in Studio.')).toBeVisible();
  await panel.getByRole('radio', { name: 'Automatic only', exact: true }).check();
  await panel
    .getByLabel(/^Kind known how/)
    .selectOption({ label: 'I or a colleague uploaded them' });
  await expect(panel.getByText('How you know does not fit what you found.')).toBeVisible();
  await expect(button(panel, 'Save and next')).toBeDisabled();
  await addTrack(panel, 1, 'en', 'Automatic');
  await addTrack(panel, 2, 'bn', 'Automatic');
  await note(panel, 'Automatic only', 'Nobody ever uploaded any');
  await expect(panel.getByText('1 of 2 videos checked')).toBeVisible();

  // The next one is not the one in front, so nothing can be noted about it.
  await expect(panel.getByText('Video 1 of 2')).toBeVisible();
  await expect(panel.getByText('Another video is open in Studio, so nothing can be')).toBeVisible();
  await expect(button(panel, 'Save and next')).toBeDisabled();
  await button(panel, 'Show the open video').click();
  await expect(panel.getByText('Video 2 of 2')).toBeVisible();
  await button(panel, 'Skip for now').click();
  await open(studio, 1);
  await note(panel, 'Both kinds', 'Someone in charge told me', [
    ['en', 'Automatic'],
    ['en', 'Uploaded or created'],
  ]);
  await expect(panel.getByText('2 of 2 videos checked')).toBeVisible();

  // The page was never touched.
  expect(await studio.evaluate(() => document.documentElement.outerHTML)).toBe(
    HTML.replace('<!doctype html>', ''),
  );

  await button(panel, 'Save as CSV').click();
  await expect(button(panel, 'Save file')).toBeDisabled();
  await panel.getByRole('checkbox', { name: /names my videos/ }).check();
  const csv = await download(panel, 'Save file');
  expect(csv.name).toMatch(/^work-list_\d{4}-\d\d-\d\d\.csv$/);
  expect(csv.text).toContain(`${ID(2)},pending,automatic-only,2,0,0,0,0,`);
  await button(panel, 'Save backup').click();
  await panel.getByRole('checkbox', { name: /names my videos/ }).check();
  const backup = await download(panel, 'Save file');

  await button(panel, 'Empty the list').click();
  await button(panel, 'Delete 2 notes').click();
  await expect(panel.getByText('The list is empty. YouTube is unchanged.')).toBeVisible();
  const restore = panel.getByLabel('Backup (.json)');
  const json = (text: string) => ({
    name: 'b.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await restore.setInputFiles(json(backup.text.replace('"live"', '"mock"')));
  await expect(panel.getByText('This is not an undamaged work list backup.')).toBeVisible();
  await restore.setInputFiles(json(backup.text));
  await expect(panel.getByText('2 of 2 videos checked')).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('opening a page is always one click on one link, and notes unlock nothing', async ({
  ext,
}) => {
  test.setTimeout(SLOW);
  const { panel } = ext;
  const studio = await standIn(ext);
  await open(studio, 1);
  await openList(panel);
  await expect(panel.getByText('The video open in Studio is not on the list')).toBeVisible();
  await button(panel, 'Add it').click();
  await panel.getByText('Add videos', { exact: true }).click();
  await choose(panel, [ID(1), ID(2), ID(3)].join('\n'));
  await expect(panel.getByText(/3 videos found, 0 repeated, 1 already on the list/)).toBeVisible();
  await compare(panel);
  await button(panel, 'Add 2 videos').click();
  await expect(panel.getByText('0 of 3 videos checked')).toBeVisible();
  await button(panel, 'Use the page in front').click();
  await note(panel, 'Automatic only', 'Nobody ever uploaded any', [['en', 'Automatic']]);

  // Saving moves the list on, and opens nothing by itself.
  await expect(panel.getByText('Video 2 of 3')).toBeVisible();
  const before = ext.context.pages().length;
  const [opened] = await Promise.all([
    ext.context.waitForEvent('page'),
    panel.getByRole('link', { name: 'Open in Studio' }).click(),
  ]);
  await opened.waitForLoadState();
  expect(opened.url()).toBe(`https://studio.youtube.com/video/${ID(2)}/made-up-page`);
  expect(await opened.evaluate(() => window.opener === null)).toBe(true);
  expect(ext.context.pages()).toHaveLength(before + 1);
  await expect(panel.getByText('This video is open in Studio.')).toBeVisible();

  await openDiagnostics(panel);
  await expect(panel.getByText('NOT VERIFIED', { exact: true })).toHaveCount(7);
  await expect(panel.getByText('Switched off in this build.')).toBeVisible();
  await nav(panel, 'Overview');
  await expect(panel.getByText('Removal locked')).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('an export without video IDs is refused, and says what it holds', async ({ ext }) => {
  const { panel } = ext;
  await openList(panel);
  await choose(panel, ['Video ID,Views', 'Some title,5', 'Other title,6,7'].join('\n'));
  await expect(panel.getByText('3 rows, 3 columns')).toBeVisible();
  await expect(panel.getByText('Video ID', { exact: true })).toBeVisible();
  await expect(panel.getByText(/No column holds video IDs or links/)).toBeVisible();
  await expect(panel.getByText(/1 row with another number of cells/)).toBeVisible();
  await expect(button(panel, /^Add \d/)).toHaveCount(0);
  expect(ext.problems).toEqual([]);
});

test('progress survives closing the browser', async ({ ext, restartBrowser }) => {
  test.setTimeout(SLOW);
  const studio = await standIn(ext);
  await open(studio, 1);
  await openList(ext.panel);
  await button(ext.panel, 'Add it').click();
  await note(ext.panel, 'No subtitles', 'I am not sure');
  await expect(ext.panel.getByText('1 of 1 video checked')).toBeVisible();

  const { panel } = await restartBrowser();
  await openList(panel);
  await expect(panel.getByText('1 of 1 video checked')).toBeVisible();
  await button(panel, 'Save numbers only').click();
  await panel.getByRole('checkbox', { name: /names no video/ }).check();
  const { name, text } = await download(panel, 'Save numbers');
  expect(name).toBe('work-list_pilot.json');
  expect(text).not.toContain('made-up');
  expect(JSON.parse(text)).toMatchObject({ listed: 1, noted: 1, classifiedAs: 'UNKNOWN' });
});

test('2,500 real videos stay quick, and the screen fits the panel', async ({ ext }) => {
  const { panel } = ext;
  await openList(panel);
  await choose(panel, Array.from({ length: 500 }, (_, i) => ID(i)).join('\n'));
  await expect(panel.getByText(/Exactly 500: Studio reports end there/)).toBeVisible();
  await choose(panel, Array.from({ length: 2_500 }, (_, i) => ID(i)).join('\n'));
  await compare(panel);
  await button(panel, 'Add 2,500 videos').click();
  await expect(panel.getByText('0 of 2,500 videos checked')).toBeVisible();
  await expect(panel.getByText('Video 1 of 2,500')).toBeVisible();
  const rows = panel.getByRole('region', { name: 'Work list videos' }).getByRole('listitem');
  expect(await rows.count()).toBeLessThan(40);
  await panel.getByLabel('Show').selectOption('pending');
  await expect(panel.getByText('0 videos', { exact: true })).toBeVisible();
  await panel.getByLabel('Show').selectOption('all');
  await panel.getByText('Add videos', { exact: true }).click();

  for (const width of [280, 360]) {
    await panel.setViewportSize({ width, height: 1_900 });
    const overflow = await panel.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    await panel.screenshot({ path: `test-results/shots/worklist-${width}.png` });
  }
  const { violations } = await new AxeBuilder({ page: panel }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);

  // Erasing demo data leaves the notes alone.
  await openDiagnostics(panel, 'Stored data');
  await button(panel, 'Erase local data').click();
  await button(panel, 'Confirm erase').click();
  await openList(panel);
  await expect(panel.getByText('0 of 2,500 videos checked')).toBeVisible();
  expect(ext.problems).toEqual([]);
});

const CHANNEL = `UC${'m'.repeat(22)}`;
const OTHER = `UC${'o'.repeat(22)}`;
const channelPage = (studio: Page, id = CHANNEL) =>
  studio.goto(`https://studio.youtube.com/channel/${id}/made-up-section`);

/** Approves the scope shown: both statements, and the number of tracks typed back. */
async function approve(panel: Page, tracks: number, label: string) {
  const scope = panel.getByRole('region', { name: 'Scope to approve' });
  await expect(scope).toContainText(`${tracks} track`);
  const start = scope.getByRole('button', { name: label });
  await scope.getByRole('checkbox', { name: /I am allowed to remove/ }).check();
  await scope.getByRole('checkbox', { name: /I understand the consequences/ }).check();
  await expect(start).toBeDisabled();
  await scope.getByLabel('Type the number of tracks to confirm').fill(String(tracks + 1));
  await expect(start).toBeDisabled();
  await scope.getByLabel('Type the number of tracks to confirm').fill(String(tracks));
  await start.click();
}

async function checkAll(panel: Page, name: RegExp) {
  const region = panel.getByRole('region', { name });
  await expect(region).toBeVisible();
  for (const box of await region.getByRole('checkbox').all()) await box.check();
  return region;
}

test('a pilot, then a batch, removed by hand and recorded track by track', async ({ ext }) => {
  // About a hundred steps, each slowed by Chrome because the panel is a tab behind Studio here.
  test.setTimeout(SLOW * 5);
  const { panel } = ext;
  const studio = await standIn(ext);
  await openList(panel);
  await choose(panel, [ID(1), ID(2), ID(3)].join('\n'));
  await compare(panel);
  await button(panel, 'Add 3 videos').click();

  // Note three videos: automatic, uploaded, both, and a language twice.
  await open(studio, 1);
  await button(panel, 'Use the page in front').click();
  await note(panel, 'Automatic only', 'I am not sure', [['en', 'Automatic']]);
  await open(studio, 2);
  await note(panel, 'Uploaded or created only', 'I am not sure', [
    ['bn', 'Uploaded or created'],
    ['hi', 'Uploaded or created'],
  ]);
  await open(studio, 3);
  await note(panel, 'Both kinds', 'I am not sure', [
    ['en', 'Automatic'],
    ['en', 'Uploaded or created'],
  ]);
  await expect(panel.getByText('3 of 3 videos checked')).toBeVisible();

  // No batch before a pilot, and no session before the list is tied to a channel.
  await expect(panel.getByText('Plan a removal session')).toHaveCount(0);
  await open(studio, 1);
  await panel.getByRole('checkbox', { name: /^Track 1: en, automatic/ }).check();
  await approve(panel, 1, 'Approve the pilot');
  await expect(panel.getByText('Tie the work list to your channel first.')).toBeVisible();
  await channelPage(studio);
  await button(panel, 'Tie the list to the channel in front').click();
  await expect(panel.getByText(/The list is tied to channel UCmm/)).toBeVisible();
  await approve(panel, 1, 'Approve the pilot');
  await expect(panel.getByText('Pilot: one track')).toBeVisible();

  // Recording needs the video in front, and every check for "removed".
  const remove = (n: string) => panel.getByRole('region', { name: new RegExp(`^Track ${n}:`) });
  await expect(remove('1').getByRole('button', { name: 'Removed and checked' })).toBeDisabled();
  await open(studio, 1);
  await expect(remove('1').getByRole('button', { name: 'Removed and checked' })).toBeDisabled();
  await checkAll(panel, /^Track 1: en, automatic/);
  await remove('1').getByRole('button', { name: 'Removed and checked' }).click();
  await expect(panel.getByText('Removed and checked by you')).toBeVisible();

  // The pilot passed: a batch covers every other track, of every kind.
  await expect(panel.getByText('Plan a removal session')).toBeVisible();
  await expect(panel.getByText(/^4 tracks in 2 videos\. Left out/)).toBeVisible();
  await button(panel, 'Review this scope').click();
  await expect(panel.getByRole('region', { name: 'Scope to approve' })).toContainText(
    '1 automatic, 3 uploaded or created, 0 not sure',
  );
  const plan = await download(panel, 'Save this scope as CSV');
  expect(plan.text.trim().split('\r\n')).toHaveLength(5);
  await channelPage(studio, OTHER);
  await approve(panel, 4, 'Approve and start');
  await expect(panel.getByText('Open a page of the tied channel in Studio first.')).toBeVisible();
  await channelPage(studio);
  await approve(panel, 4, 'Approve and start');
  await expect(panel.getByText('Removal session')).toBeVisible();

  // Another channel in front pauses the session by itself, and resuming is refused there.
  await channelPage(studio, OTHER);
  await expect(panel.getByText('Paused: another channel is open.')).toBeVisible();
  await expect(button(panel, 'Resume')).toBeDisabled();
  await channelPage(studio);
  await button(panel, 'Resume').click();

  // Video 2: one removed, one not sure, then settled by looking again.
  await open(studio, 2);
  await checkAll(panel, /^Track 1: bn/);
  await remove('1').getByRole('button', { name: 'Removed and checked' }).click();
  await remove('2').getByRole('button', { name: 'Not sure' }).click();
  await expect(panel.getByText('Not sure: look again')).toBeVisible();

  // The emergency stop pauses the session and blocks recording until released and resumed.
  await button(panel, 'Stop').click();
  await expect(panel.getByText('Emergency stop is engaged.')).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Removal session', exact: true })).toBeVisible();
  await expect(panel.getByText('paused', { exact: true })).toBeVisible();
  await button(panel, 'Release').click();
  await button(panel, 'Confirm release').click();
  await expect(panel.getByText('paused', { exact: true })).toBeVisible();
  await button(panel, 'Resume').click();

  // Video 3: a track that came back later is open again and needs a look.
  await open(studio, 3);
  await checkAll(panel, /^Track 1: en, automatic/);
  await remove('1').getByRole('button', { name: 'Removed and checked' }).click();
  await checkAll(panel, /^Track 2: en, uploaded/);
  await remove('2').getByRole('button', { name: 'Removed and checked' }).click();
  await expect(panel.getByRole('heading', { name: 'Removal session', exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: 'It came back' }).first().click();
  await expect(panel.getByText('Came back. Remove it again')).toBeVisible();

  await open(studio, 2);
  const uncertain = panel.getByRole('listitem').filter({ hasText: 'Not sure: look again' });
  await expect(uncertain).toBeVisible();
  for (const box of await uncertain.getByRole('checkbox').all()) await box.check();
  await uncertain.getByRole('button', { name: 'Record this look' }).click();
  await expect(panel.getByText('Not sure: look again')).toHaveCount(0);

  await button(panel, 'Save tracks as CSV').click();
  await panel.getByRole('checkbox', { name: /names my videos/ }).check();
  const tracks = await download(panel, 'Save file');
  const rows = tracks.text.trim().split('\r\n').slice(1);
  expect(rows).toHaveLength(5);
  expect(rows.filter((row) => row.includes(',removed,true,true,true,'))).toHaveLength(4);
  expect(rows.filter((row) => row.endsWith(',person'))).toHaveLength(4);
  // The stand-in pages were never touched.
  expect(await studio.evaluate(() => document.documentElement.outerHTML)).toBe(
    HTML.replace('<!doctype html>', ''),
  );
  expect(ext.problems).toEqual([]);
});

test('a large-list workflow: import errors, later looks, batch size, restart, report', async ({
  ext,
  restartBrowser,
}) => {
  test.setTimeout(SLOW * 4);
  const { panel } = ext;
  const studio = await standIn(ext);
  await openList(panel);

  // A broken ID is shown with its row, and never added.
  await choose(panel, ['Video ID', ID(1), ID(2), ID(3), 'broken1234', ID(1)].join('\n'));
  await expect(
    panel.getByText('3 videos found, 1 repeated, 0 already on the list, 2 other cells left out.'),
  ).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Rejected cells' })).toHaveText('Row 5: broken1234');
  await compare(panel);
  await button(panel, 'Add 3 videos').click();

  await open(studio, 1);
  await button(panel, 'Use the page in front').click();
  await note(panel, 'Automatic only', 'I am not sure', [['bn', 'Automatic']]);
  await open(studio, 2);
  await note(panel, 'Uploaded or created only', 'I am not sure', [['en', 'Uploaded or created']]);

  // The pilot: one automatic Bangla track, as in the user's real pilot, but on a stand-in page.
  await open(studio, 1);
  await button(panel, 'Show the open video')
    .click()
    .catch(() => undefined);
  await panel.getByRole('checkbox', { name: /^Track 1: bn, automatic/ }).check();
  await channelPage(studio);
  await button(panel, 'Tie the list to the channel in front').click();
  await approve(panel, 1, 'Approve the pilot');
  await open(studio, 1);
  await checkAll(panel, /^Track 1: bn, automatic/);
  await panel
    .getByRole('region', { name: /^Track 1: bn/ })
    .getByRole('button', { name: 'Removed and checked' })
    .click();
  await expect(panel.getByText('Removed and checked by you')).toBeVisible();

  // A later look is recorded with the track's history; nothing earlier is lost.
  await button(panel, 'Still gone').click();
  await expect(panel.getByText('Removed, checked, still gone later')).toBeVisible();
  await panel.getByText('History (2)').click();
  await expect(panel.getByRole('list', { name: 'History of track 1' })).toContainText(
    'later look: still gone',
  );

  // A batch of at most 10 videos: the default is 50.
  await expect(panel.getByLabel('Videos in this batch, at most')).toHaveValue('50');
  await panel.getByLabel('Videos in this batch, at most').selectOption('10');
  await expect(panel.getByText(/^1 track in 1 video\. Left out/)).toBeVisible();
  await button(panel, 'Review this scope').click();
  await channelPage(studio);
  await approve(panel, 1, 'Approve and start');
  await expect(panel.getByRole('heading', { name: 'Removal session' })).toBeVisible();

  // After a browser restart the session waits, paused, for the person.
  const after = (await restartBrowser()).panel;
  await openList(after);
  await expect(after.getByRole('heading', { name: 'Removal session' })).toBeVisible();
  await expect(after.getByText('paused', { exact: true })).toBeVisible();
  await expect(after.getByText('Data check: the records fit together.')).toBeVisible();

  await after.getByLabel('Find a video ID').fill(ID(2));
  await expect(after.getByText('1 video', { exact: true })).toBeVisible();

  await button(after, 'Save report as JSON').click();
  await after.getByRole('checkbox', { name: /names my videos/ }).check();
  const report = await download(after, 'Save file');
  expect(report.name).toMatch(/^work-list_\d{4}-\d\d-\d\d_report\.json$/);
  const parsed = JSON.parse(report.text) as {
    verifiedByExtension: boolean;
    simulated: boolean;
    summary: Record<string, number>;
    sessions: { kind: string; state: string; removed: number }[];
  };
  expect(parsed.verifiedByExtension).toBe(false);
  expect(parsed.simulated).toBe(false);
  expect(parsed.summary).toMatchObject({
    videos: 3,
    notInspected: 1,
    tracks: 2,
    removedChecked: 1,
    pendingTracks: 1,
    stillGoneLater: 1,
  });
  expect(parsed.sessions.map((s) => [s.kind, s.state, s.removed])).toEqual([
    ['batch', 'paused', 0],
    ['pilot', 'finished', 1],
  ]);
});
