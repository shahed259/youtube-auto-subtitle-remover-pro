import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { button, download, openDiagnostics } from './helpers';

/** An invented picture: red everywhere is "private", one green part is what the example needs. */
async function screenshot(panel: Page): Promise<Buffer> {
  const base64 = await panel.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas');
    context.fillStyle = '#ff0000';
    context.fillRect(0, 0, 800, 600);
    context.fillStyle = '#00ff00';
    context.fillRect(200, 150, 200, 100);
    context.fillRect(600, 400, 100, 50);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  return Buffer.from(base64, 'base64');
}

/** A text note inside the file, as screenshot tools add. */
function withNote(png: Buffer): Buffer {
  const body = Buffer.from('tEXtAuthor\0someone@example.com');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length - 4);
  const crc = Buffer.alloc(4);
  let value = 0xffffffff;
  for (const byte of body) {
    value ^= byte;
    for (let i = 0; i < 8; i += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  crc.writeUInt32BE((value ^ 0xffffffff) >>> 0);
  return Buffer.concat([png.subarray(0, 33), length, body, crc, png.subarray(33)]);
}

/** Counts the colours in a saved picture, in the browser. */
const colours = (panel: Page, png: Buffer) =>
  panel.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas');
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const counts: Record<string, number> = {};
    for (let i = 0; i < data.length; i += 4) {
      const key = [data[i], data[i + 1], data[i + 2]].join(',');
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return { width: bitmap.width, height: bitmap.height, counts };
  }, png.toString('base64'));

const picture = (buffer: Buffer, mimeType = 'image/png') => ({
  name: 'Rahim private channel.png',
  mimeType,
  buffer,
});
const chooser = (panel: Page) => panel.getByLabel(/^Screenshot \(/);
const region = (panel: Page, name: string) => panel.getByRole('region', { name });

async function uncover(panel: Page, [left, top, width, height]: readonly number[]) {
  const summary = panel.getByText('Type the numbers instead');
  if (!(await panel.getByLabel('left').isVisible())) await summary.click();
  for (const [name, value] of Object.entries({ left, top, width, height })) {
    await panel.getByLabel(name, { exact: true }).fill(String(value));
  }
  await button(panel, 'Uncover this part').click();
}

async function tickAll(panel: Page, name: string) {
  await expect(region(panel, name)).toBeVisible();
  for (const box of await region(panel, name).getByRole('checkbox').all()) await box.check();
}

async function agree(panel: Page) {
  for (const text of [/owner agreed/, /public videos only/, /I only looked/]) {
    await panel.getByRole('checkbox', { name: text }).check();
  }
}

async function addRow(panel: Page, number: number, language: string, kind: string, basis: string) {
  await button(panel, 'Add subtitle row').click();
  const row = panel.getByRole('group', { name: `Subtitle row ${number}` });
  await row.getByLabel(/^Language code/).fill(language);
  await row.getByLabel('I know it is').selectOption({ label: kind });
  await row.getByLabel('How I know').selectOption({ label: basis });
  return row;
}

const REVIEW = 'Record, exactly as it will be saved';
const PICTURE = 'Picture, exactly as it will be saved';

test('a cleaned picture holds only what was uncovered, on black', async ({ ext }) => {
  const { panel } = ext;
  const requests: string[] = [];
  ext.context.on('request', (request) => {
    if (!request.url().startsWith('chrome-extension:')) requests.push(request.url());
  });
  await openDiagnostics(panel, 'Evidence');
  const original = withNote(await screenshot(panel));
  expect(original.includes('someone@example.com')).toBe(true);
  await chooser(panel).setInputFiles(picture(original));
  await expect(button(panel, 'Review picture')).toBeDisabled();

  await uncover(panel, [200, 150, 200, 100]);
  await uncover(panel, [600, 400, 100, 50]);
  await button(panel, 'Review picture').click();
  const save = button(panel, 'Save cleaned picture');
  await expect(save).toBeDisabled();
  await panel.screenshot({ path: 'test-results/shots/evidence-picture.png', fullPage: true });
  await region(panel, PICTURE).getByRole('checkbox').first().check();
  await expect(save).toBeDisabled();

  // Going back and changing anything asks for a new review.
  await region(panel, PICTURE).getByRole('button', { name: 'Go back' }).click();
  await button(panel, 'Cover part 2').click();
  await uncover(panel, [600, 400, 100, 50]);
  await button(panel, 'Review picture').click();
  await expect(region(panel, PICTURE)).toBeVisible();
  await expect(region(panel, PICTURE).getByRole('checkbox', { checked: true })).toHaveCount(0);
  await tickAll(panel, PICTURE);
  const [file] = await Promise.all([panel.waitForEvent('download'), save.click()]);
  expect(file.suggestedFilename()).toMatch(/^studio-shot_automatic-only_1_[0-9a-f]{8}\.png$/);
  const saved = readFileSync(await file.path());

  // Cropped to the parts: 200..700 by 150..450. Red was never copied, nor was the note.
  const { width, height, counts } = await colours(panel, saved);
  expect([width, height]).toEqual([500, 300]);
  expect(counts).toEqual({
    '0,255,0': 200 * 100 + 100 * 50,
    '0,0,0': 500 * 300 - 200 * 100 - 100 * 50,
  });
  expect(saved.includes('someone@example.com')).toBe(false);
  expect(saved.includes('tEXt')).toBe(false);

  await expect(panel.getByText('A cleaned picture is linked.')).toBeVisible();
  expect(requests).toEqual([]);
  const stored = await panel.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name ?? '');
    return JSON.stringify([names, localStorage.length, sessionStorage.length]);
  });
  expect(stored).toBe('[["auto-subtitle-remover"],0,0]');
  expect(ext.problems).toEqual([]);
});

test('parts can be drawn with the mouse, and only pictures are accepted', async ({ ext }) => {
  const { panel } = ext;
  await openDiagnostics(panel, 'Evidence');
  const png = await screenshot(panel);
  await chooser(panel).setInputFiles(picture(Buffer.from('<svg/>'), 'image/svg+xml'));
  await expect(panel.getByText('Choose a PNG, JPEG or WebP picture.')).toBeVisible();
  await chooser(panel).setInputFiles(picture(Buffer.from('<html>'), 'image/png'));
  await expect(panel.getByText('The picture could not be read.')).toBeVisible();
  await chooser(panel).setInputFiles(picture(png));

  const canvas = panel.getByTestId('screenshot');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('no canvas');
  const at = (x: number, y: number) =>
    [box.x + (x * box.width) / 800, box.y + (y * box.height) / 600] as const;
  await panel.mouse.move(...at(220, 160));
  await panel.mouse.down();
  await panel.mouse.move(...at(300, 200));
  await panel.mouse.move(...at(380, 240));
  await panel.mouse.up();
  await expect(panel.getByText(/^Part 1: 1\d\d × \d\d$/)).toBeVisible();
  // A click without a drag uncovers nothing.
  await panel.mouse.click(...at(700, 500));
  await expect(panel.getByText(/^Part 2/)).toHaveCount(0);
  await uncover(panel, [0, 0, 800, 600]);
  await expect(panel.getByText(/More than half is uncovered/)).toBeVisible();
  // Another example starts with no picture.
  await panel.getByLabel('Example').selectOption('manual-only');
  await expect(panel.getByTestId('screenshot')).toHaveCount(0);
  expect(ext.problems).toEqual([]);
});

test('a record needs agreement, private words, a fitting answer and a review', async ({ ext }) => {
  const { panel } = ext;
  await openDiagnostics(panel, 'Evidence');
  const review = button(panel, 'Review record');
  await expect(review).toBeDisabled();
  await agree(panel);
  await expect(panel.getByText('Enter private words first, so they can be checked.')).toBeVisible();
  await panel.getByLabel(/^Private words to check/).fill('Rahim Uddin');
  await expect(
    panel.getByText('Every row must be one you know is automatic.', { exact: true }),
  ).toBeVisible();
  const row = await addRow(panel, 1, 'en', 'Automatic', 'Nobody ever uploaded any');
  const wording = row.getByLabel(/^Words or badge/);
  await wording.fill('someone@example.com');
  await expect(panel.getByText(/looks private/)).toBeVisible();
  await expect(review).toBeDisabled();
  await wording.fill('by rahim uddin');
  await expect(panel.getByText(/one of your private words/)).toBeVisible();
  await wording.fill('Made-up badge');

  await review.click();
  await expect(panel.getByLabel('Record', { exact: true })).toContainText('"Made-up badge"');
  const save = button(panel, 'Save record');
  await expect(save).toBeDisabled();
  await tickAll(panel, REVIEW);
  await expect(save).toBeEnabled();
  // Any change throws the review away.
  await wording.fill('Other badge');
  await expect(save).toHaveCount(0);
  await review.click();
  await expect(region(panel, REVIEW)).toBeVisible();
  await expect(region(panel, REVIEW).getByRole('checkbox', { checked: true })).toHaveCount(0);
  await tickAll(panel, REVIEW);
  await panel.setViewportSize({ width: 360, height: 2_400 });
  await panel.screenshot({ path: 'test-results/shots/evidence-record.png' });
  const { name, text } = await download(panel, 'Save record');
  expect(name).toMatch(/^studio-record_automatic-only_1_en_[0-9a-f]{8}\.json$/);
  expect(JSON.parse(text)).toMatchObject({
    status: 'USER-REPORTED, NOT VERIFIED',
    tracks: [{ language: 'en', kind: 'automatic', basis: 'never-uploaded' }],
  });
  expect(text.toLowerCase()).not.toContain('rahim');

  // It counts towards the first item, classifies nothing, and the next one starts empty.
  await expect(panel.getByText('1 of 2')).toBeVisible();
  await expect(panel.getByText(/classified as UNKNOWN\. What a person saw/)).toBeVisible();
  await expect(panel.getByText('CONFIRMED_ASR')).toHaveCount(0);
  await expect(panel.getByRole('group', { name: 'Subtitle row 1' })).toHaveCount(0);
  await expect(panel.getByRole('checkbox', { name: /owner agreed/ })).not.toBeChecked();

  // Nothing was stored: after leaving, the saved file brings it back, and only if unchanged.
  await panel.reload();
  await openDiagnostics(panel, 'Evidence');
  await expect(panel.getByText('1 of 2')).toHaveCount(0);
  const add = panel.getByLabel('Saved records (.json)');
  const json = (body: string) => ({
    name: 'r.json',
    mimeType: 'application/json',
    buffer: Buffer.from(body),
  });
  await add.setInputFiles(json(text.replace('Other badge', 'Third badge')));
  await expect(panel.getByText(/was changed after it was made/)).toBeVisible();
  await add.setInputFiles(json('<html>a saved page</html>'));
  await expect(panel.getByText('This is not a record made here.')).toBeVisible();
  await add.setInputFiles(json(text));
  await expect(panel.getByText('1 of 2')).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('a guess is recorded but does not count, and the channel needs no ID', async ({ ext }) => {
  const { panel } = ext;
  await openDiagnostics(panel, 'Evidence');
  await panel.getByLabel(/^Private words to check/).fill('Rahim Uddin');
  await agree(panel);
  await addRow(panel, 1, 'bn', 'Automatic', 'Only because Studio says so');
  await expect(panel.getByText(/rests on Studio’s wording or a guess/)).toBeVisible();
  await button(panel, 'Review record').click();
  await tickAll(panel, REVIEW);
  await download(panel, 'Save record');
  await expect(panel.getByText('0 of 2, 1 not counted')).toBeVisible();

  await panel.getByLabel('Example').selectOption('channel-identity');
  await agree(panel);
  await panel.getByLabel('Address contains an ID starting with UC').selectOption('yes');
  await button(panel, 'Review record').click();
  await tickAll(panel, REVIEW);
  const { text } = await download(panel, 'Save record');
  expect(JSON.parse(text)).toMatchObject({
    identity: { addressShowsId: 'yes', pageShowsSameId: 'not-sure' },
    tracks: [],
  });
  await button(panel, 'Connection').click();
  // Whatever was recorded, nothing about real access has changed.
  await expect(panel.getByText('0 of 7 required captures reviewed.')).toBeVisible();
  await expect(panel.getByText('NOT VERIFIED', { exact: true })).toHaveCount(7);
  await expect(panel.getByText('Switched off in this build.')).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('the guide is usable at side panel width and with assistive tools', async ({ ext }) => {
  const { panel } = ext;
  await openDiagnostics(panel, 'Evidence');
  await panel.getByLabel(/^Private words to check/).fill('Rahim Uddin');
  await chooser(panel).setInputFiles(picture(await screenshot(panel)));
  await uncover(panel, [200, 150, 200, 100]);
  await agree(panel);
  await addRow(panel, 1, 'en', 'Automatic', 'Nobody ever uploaded any');
  await button(panel, 'Review record').click();
  for (const width of [280, 360]) {
    await panel.setViewportSize({ width, height: 2_800 });
    const overflow = await panel.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    await panel.screenshot({ path: `test-results/shots/evidence-guide-${width}.png` });
  }
  await button(panel, 'Review picture').click();
  const { violations } = await new AxeBuilder({ page: panel }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
});
