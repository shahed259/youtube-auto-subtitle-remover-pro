import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { button, download, nav, openDiagnostics } from './helpers';

const SECRET = 'someone@example.com';
const TOKEN = 'ya29.SECRETTOKENVALUE';

/** An invented page. It proves the tool, and says nothing about what YouTube looks like. */
const savedPage = (marker: string) => `<!doctype html><html><head><title>Private title</title>
<script>window.__ran = true; ytcfg = {"ID_TOKEN":"${TOKEN}"}</script>
<style>p{color:red}</style></head>
<body onload="window.__ran = true" style="color:red">
<made-up-list data-user="${SECRET}">
  <made-up-row class="row style-scope ${marker === 'Automatic' ? 'kind-a' : ''}" id="dQw4w9WgXcQ">
    <a href="https://studio.youtube.com/video/dQw4w9WgXcQ/x?authuser=${SECRET}">My private video</a>
    <span aria-label="${marker}">${marker}</span>
    <img src="https://example.com/x.png" onerror="window.__ran = true">
  </made-up-row>
</made-up-list>
<script>window.__ran = true</script></body></html>`;

const file = (name: string, text: string) => ({
  name,
  mimeType: name.endsWith('json') ? 'application/json' : 'text/html',
  buffer: Buffer.from(text),
});

const privateWords = (panel: Page) => panel.getByLabel(/^Private words to check/);

/** The saved-page tools are folded away: the first example does not need them. */
async function openStructure(panel: Page) {
  await openDiagnostics(panel, 'Evidence');
  await expect(panel.getByLabel('Saved page (.html)')).toBeHidden();
  await panel.getByText('Page structure (on hold)').click();
}

/** Nothing is saved before it was shown and every statement was ticked. */
async function saveReviewed(panel: Page, review: string, saveLabel: string) {
  await button(panel, review).click();
  const save = button(panel, saveLabel);
  const ticks = panel.getByRole('region').filter({ has: save }).getByRole('checkbox');
  const count = await ticks.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    await expect(save).toBeDisabled();
    await ticks.nth(i).check();
  }
  return download(panel, saveLabel);
}
const savePage = (panel: Page) => saveReviewed(panel, 'Review file', 'Save sanitized file');
const saveReport = (panel: Page) =>
  saveReviewed(panel, 'Review pilot report', 'Save pilot report (numbers only)');

async function makeBundle(panel: Page, marker: string, scenario: string, keep = true) {
  await privateWords(panel).fill('My private video\nsomeone@example.com');
  await panel.getByLabel('Saved page (.html)').setInputFiles(file('page.html', savedPage(marker)));
  if (keep) await panel.getByRole('checkbox', { name: new RegExp(`^${marker}`) }).check();
  // Has to be chosen for every file.
  await expect(button(panel, 'Review file')).toBeDisabled();
  await panel.getByLabel('This page shows').selectOption(scenario);
  return savePage(panel);
}

test('shows NOT VERIFIED for everything that has no evidence', async ({ ext }) => {
  const { panel } = ext;
  await openDiagnostics(panel);
  await expect(panel.getByText('NOT VERIFIED', { exact: true })).toHaveCount(7);
  await expect(panel.getByText('0 of 7 required captures reviewed.')).toBeVisible();
  await expect(panel.getByText('Switched off in this build.')).toBeVisible();
  await panel.screenshot({ path: 'test-results/shots/diag-connection.png', fullPage: true });
  expect(ext.problems).toEqual([]);
});

test('detecting a Studio page does not change channel access', async ({ ext }) => {
  const { panel, context } = ext;
  await openDiagnostics(panel);
  const channelId = `UC${'a'.repeat(22)}`;
  const html = '<!doctype html><html><head></head><body>stand-in</body></html>';
  await context.route('https://studio.youtube.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: html }),
  );
  const studio = await context.newPage();
  await studio.goto(`https://studio.youtube.com/channel/${channelId}/translations`);
  await studio.bringToFront();
  await expect(
    panel.getByText(/^\/channel\/…\/translations\. Address of a channel page\./),
  ).toBeVisible();
  await expect(panel.getByText(/^It answered, is this build, and names the/)).toBeVisible();
  await expect(panel.getByText('OK', { exact: true })).toHaveCount(6);
  await expect(panel.getByText('Off', { exact: true })).toHaveCount(3);
  await panel.setViewportSize({ width: 360, height: 1_900 });
  await panel.screenshot({ path: 'test-results/shots/diag-detected.png' });
  await expect(panel.getByText('No verified reader exists for any Studio page.')).toBeVisible();
  await expect(panel.getByText('NOT VERIFIED', { exact: true })).toHaveCount(7);
  expect(await studio.evaluate(() => document.documentElement.outerHTML)).toBe(
    html.replace('<!doctype html>', ''),
  );

  const saved = await download(panel, 'Save diagnostics');
  expect(saved.text).not.toContain(channelId);
  expect(JSON.parse(saved.text)).toMatchObject({
    connection: { state: 'connected', route: '/channel/…/translations' },
    liveReadAllowed: false,
    permissions: ['sidePanel'],
  });
});

test('sanitizes a saved page on this device and keeps only what was ticked', async ({ ext }) => {
  const { panel } = ext;
  const requests: string[] = [];
  ext.context.on('request', (request) => {
    if (!request.url().startsWith('chrome-extension:')) requests.push(request.url());
  });
  await openStructure(panel);
  const { name, text } = await makeBundle(panel, 'Automatic', 'automatic-only');
  expect(name).toMatch(/^studio-evidence_automatic-only_en_[0-9a-f]{8}\.json$/);
  for (const secret of [SECRET, TOKEN, 'dQw4w9WgXcQ', 'private', 'https', 'authuser', 'ytcfg']) {
    expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
  }
  const bundle = JSON.parse(text) as { status: string };
  expect(bundle.status).toBe('NOT VERIFIED');
  expect(text).toContain('Automatic');
  expect(text).toContain('made-up-row');

  // Nothing in the page ran, was loaded, or was stored.
  expect(await panel.evaluate(() => '__ran' in window)).toBe(false);
  expect(requests).toEqual([]);
  const stored = await panel.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name ?? '');
    return JSON.stringify([names, localStorage.length, sessionStorage.length]);
  });
  expect(stored).toBe('[["auto-subtitle-remover"],0,0]');
  expect(ext.problems).toEqual([]);
});

test('checks private words, and will not save without them', async ({ ext }) => {
  const { panel } = ext;
  await openStructure(panel);
  await panel
    .getByLabel('Saved page (.html)')
    .setInputFiles(file('p.html', savedPage('Automatic')));
  await panel.getByLabel('This page shows').selectOption('automatic-only');
  const save = button(panel, 'Review file');
  await expect(panel.getByText('Enter private words, so they can be checked.')).toBeVisible();
  await expect(save).toBeDisabled();

  await privateWords(panel).fill('Not on this page at all');
  await expect(panel.getByText(/None was found on the page/)).toBeVisible();
  await privateWords(panel).fill('my PRIVATE video\nab');
  await expect(
    panel.getByText(/1 checked, 1 on the page, 0 left\. IDs: 1 on the page, 0 left\./),
  ).toBeVisible();
  await expect(panel.getByText(/1 private word not used/)).toBeVisible();
  // Never offered for keeping either.
  await expect(panel.getByRole('checkbox', { name: /private video/ })).toHaveCount(0);
  await expect(save).toBeEnabled();
  await panel.setViewportSize({ width: 360, height: 1_700 });
  await panel.screenshot({ path: 'test-results/shots/evidence-pilot.png' });

  // Numbers only: nothing the user typed and nothing from the page.
  const { name, text } = await saveReport(panel);
  expect(name).toBe('evidence-pilot.json');
  for (const secret of ['private video', 'someone', 'dQw4w9WgXcQ', 'made-up', 'ya29']) {
    expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
  }
  expect(JSON.parse(text)).toMatchObject({
    problem: null,
    privateWords: { given: 1, onPage: 1, left: 0 },
    ids: { found: 1, left: 0 },
  });
  expect(await panel.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test('bans an ID that only the head of the page names, however it is written', async ({ ext }) => {
  const { panel } = ext;
  await openStructure(panel);
  // Shapes that pass for words, so only an exact ban can catch them.
  const [inCode, inLink, encoded] = ['abcdefghijk', 'lookslikeab', 'justletters'];
  const html = `<!doctype html><html><head><script>x={"videoId":"${inCode}"}</script>
    <link rel="canonical" href="https://studio.youtube.com/video/${inLink}/edit">
    <meta content="https%3A%2F%2Fstudio.youtube.com%2Fvideo%2F${encoded}%2Fedit"></head>
    <body><p>My private video</p>
    <div class="row ${inCode}" id="${inLink}"><b data-testid="${encoded}"></b></div></body></html>`;
  await privateWords(panel).fill('My private video');
  await panel.getByLabel('Saved page (.html)').setInputFiles(file('head.html', html));
  await panel.getByLabel('This page shows').selectOption('automatic-only');
  await expect(panel.getByText(/IDs: 3 on the page, 0 left./)).toBeVisible();
  const { text } = await savePage(panel);
  for (const id of [inCode, inLink, encoded]) expect(text).not.toContain(id);
  expect(text).toContain('"tag": "div"'); // The structure stays; a value naming an ID goes whole.
});

test('a page that cannot be used still gives a report without any of it', async ({ ext }) => {
  const { panel } = ext;
  await openStructure(panel);
  const many = `<body><p>My private video</p>${'<i></i>'.repeat(60_010)}</body>`;
  await panel.getByLabel('Saved page (.html)').setInputFiles(file('big.html', many));
  await expect(
    panel.getByText('The page has too many elements to read safely.').first(),
  ).toBeVisible();
  await expect(button(panel, 'Review file')).toHaveCount(0);
  const { text } = await saveReport(panel);
  expect(text).not.toContain('private video');
  expect(JSON.parse(text)).toMatchObject({
    problem: 'too-many-elements',
    facts: { elements: 60_012 },
    kept: null,
  });
  await button(panel, 'Discard').click();

  const ids = Array.from(
    { length: 520 },
    (_, i) => `<a href="/video/${String(i).padStart(11, 'a')}/x"></a>`,
  );
  await panel.getByLabel('Saved page (.html)').setInputFiles(file('ids.html', ids.join('')));
  await expect(panel.getByText(/names too many videos or channels/).first()).toBeVisible();
  await expect(button(panel, 'Review file')).toHaveCount(0);

  // Content Chrome saved as closed parts is counted and never read.
  const closed =
    '<body><div><template shadowrootmode="open"><p>My private video</p></template></div></body>';
  await panel.getByLabel('Saved page (.html)').setInputFiles(file('closed.html', closed));
  await expect(panel.getByText(/1 closed part,/)).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('keeps no wording by default, and refuses edited files', async ({ ext }) => {
  const { panel } = ext;
  await openStructure(panel);
  const { text } = await makeBundle(panel, 'Automatic', 'automatic-only', false);
  expect(text).not.toContain('"Automatic"');

  const add = panel.getByLabel('Sanitized files (.json)');
  await add.setInputFiles(file('a.json', text.replace('automatic-only', 'manual-only')));
  await expect(panel.getByText(/was changed after it was made/)).toBeVisible();
  await add.setInputFiles(file('a.json', text.replace('"text": []', `"text": ["${SECRET}"]`)));
  await expect(panel.getByText(/not fully sanitized/)).toBeVisible();
  await add.setInputFiles(file('a.json', savedPage('x')));
  await expect(panel.getByText('This is not a sanitized evidence file.')).toBeVisible();
});

test('compares captures without ever calling the result verified', async ({ ext }) => {
  const { panel } = ext;
  await openStructure(panel);
  await makeBundle(panel, 'Automatic', 'automatic-only');
  await makeBundle(panel, 'Creator', 'manual-only');
  await expect(panel.getByText('wording "Automatic"')).toBeVisible();
  await expect(panel.getByText('attribute made-up-row[class~=kind-a]')).toBeVisible();
  await expect(panel.getByText(/NOT VERIFIED. Not used for anything/)).toBeVisible();
  await expect(panel.getByText('Needs a second interface language.')).toBeVisible();
  await expect(panel.getByText('VERIFIED', { exact: true })).toHaveCount(0);
  await panel
    .getByLabel('Saved page (.html)')
    .setInputFiles(file('p.html', savedPage('Automatic')));
  const { violations } = await new AxeBuilder({ page: panel }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  for (const width of [280, 360]) {
    await panel.setViewportSize({ width, height: 2_000 });
    const overflow = await panel.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    await panel.screenshot({ path: `test-results/shots/diag-evidence-${width}.png` });
  }
  expect(ext.problems).toEqual([]);
});

test('finds damaged data, stays usable, and can erase it', async ({ ext }) => {
  const { panel, worker } = ext;
  await button(panel, 'Load demo data').click();
  await expect(panel.getByText('2,500 videos, none inspected yet')).toBeVisible();
  await worker.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('auto-subtitle-remover');
        open.onerror = () => reject(new Error('open'));
        open.onsuccess = () => {
          const tx = open.result.transaction('videos', 'readwrite');
          const cursor = tx.objectStore('videos').openCursor();
          cursor.onsuccess = () => {
            // A title that is not text breaks any screen that searches or shows it.
            cursor.result?.update({ ...(cursor.result.value as object), title: { broken: true } });
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  await panel.reload();
  await nav(panel, 'Videos');
  await expect(panel.getByText('This screen could not be shown')).toBeVisible();
  // The rest of the panel, and the stop above all, still work.
  await expect(button(panel, 'Stop')).toBeVisible();
  await nav(panel, 'Reports');
  await button(panel, 'Activity').click();
  await expect(panel.getByText(/panel\.error/).first()).toBeVisible();

  await openDiagnostics(panel, 'Stored data');
  await button(panel, 'Check now').click();
  await expect(panel.getByText('1 unreadable record in videos')).toBeVisible();
  await panel.screenshot({ path: 'test-results/shots/diag-damaged.png' });
  await button(panel, 'Erase local data').click();
  await button(panel, 'Confirm erase').click();
  await expect(panel.getByText('Local data erased.')).toBeVisible();
  await button(panel, 'Check now').click();
  await expect(panel.getByText('No problems found')).toBeVisible();
  await nav(panel, 'Overview');
  await button(panel, 'Load demo data').click();
  await expect(panel.getByText('2,500 videos, none inspected yet')).toBeVisible();
});

test('the stop works even when the background does not', async ({ ext }) => {
  const { panel } = ext;
  await panel.evaluate(() => {
    chrome.runtime.sendMessage = () => Promise.reject(new Error('gone'));
  });
  await button(panel, 'Stop').click();
  await expect(panel.getByText(/Stop saved, but the background did not answer/)).toBeVisible();
  await panel.reload();
  await expect(panel.getByText('Emergency stop is engaged.')).toBeVisible();
});

test('the diagnostics code ships no reader for YouTube pages', () => {
  const content = readFileSync(new URL('../../test-dist/studio.js', import.meta.url), 'utf8');
  expect(content).not.toContain('document');
});
