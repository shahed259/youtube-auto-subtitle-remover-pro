import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { Checkpoint, Job, JobItem, Operation } from '@/core/queue/models';
import { expect } from './fixtures';

export const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();

export const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

export const settled = async (page: Page) =>
  Number(await page.getByRole('progressbar').first().getAttribute('aria-valuenow'));

interface QueueRecord {
  job: Job;
  items: JobItem[];
  checkpoints: Checkpoint[];
  events: Operation[];
}

/** The newest job exactly as stored, read in one transaction. */
export function queueRecord(page: Page): Promise<QueueRecord> {
  return page.evaluate(
    () =>
      new Promise<QueueRecord>((resolve, reject) => {
        const open = indexedDB.open('auto-subtitle-remover');
        open.onerror = () => reject(new Error('Could not open storage.'));
        open.onsuccess = () => {
          const names = ['jobs', 'jobItems', 'checkpoints', 'operations'];
          const tx = open.result.transaction(names, 'readonly');
          const all = names.map((name) => tx.objectStore(name).getAll());
          tx.onabort = () => reject(new Error('Could not read storage.'));
          tx.oncomplete = () => {
            open.result.close();
            const [jobs = [], items = [], points = [], events = []] = all.map(
              (request) => request.result as unknown[],
            );
            const job = (jobs as Job[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
            if (!job) {
              reject(new Error('There is no job.'));
              return;
            }
            const ours = ({ jobId }: { jobId: string }) => jobId === job.jobId;
            resolve({
              job,
              items: (items as JobItem[]).filter(ours),
              checkpoints: (points as Checkpoint[]).filter(ours),
              events: (events as Operation[]).filter(ours),
            });
          };
        };
      }),
  );
}

const isInFlight = (item: JobItem) => item.state === 'in-flight';
const settledIn = ({ items }: QueueRecord) =>
  items.filter((item) => !['pending', 'in-flight', 'retry-wait'].includes(item.state)).length;

/**
 * Checks a paused or stopped job: the batch in progress may end, however long that takes, and nothing
 * else may change. Waits for recorded states, never for an amount of time.
 */
export async function expectHalted(page: Page, batchSize: number): Promise<QueueRecord> {
  await expect.poll(async () => (await queueRecord(page)).job.state).toBe('paused');
  const atHalt = await queueRecord(page);
  const inProgress = new Set(atHalt.items.filter(isInFlight).map((item) => item.seq));
  expect(inProgress.size).toBeLessThanOrEqual(batchSize);

  await expect.poll(async () => (await queueRecord(page)).items.filter(isInFlight).length).toBe(0);
  const ended = await queueRecord(page);
  const others = ({ items }: QueueRecord) => items.filter((item) => !inProgress.has(item.seq));
  expect(others(ended)).toEqual(others(atHalt));
  await expectNoNewBatch(page, ended);
  return ended;
}

/** Nothing has been handed out or recorded since the job halted. */
export async function expectNoNewBatch(page: Page, halted: QueueRecord): Promise<void> {
  const now = await queueRecord(page);
  expect(now.job.state).toBe('paused');
  expect(now.items).toEqual(halted.items);
  expect(now.checkpoints).toEqual(halted.checkpoints);
  // The journal and checkpoints are append-only, so a batch between two looks would still show.
  const pausedAt = now.events.filter((event) => event.event === 'job-paused').at(-1)?.at;
  if (pausedAt === undefined) throw new Error('The pause was not recorded.');
  const since = now.checkpoints.filter((point) => point.at > pausedAt);
  expect(since.length).toBeLessThanOrEqual(1);
  await expect.poll(() => settled(page)).toBe(settledIn(now));
}

export async function openDiagnostics(page: Page, tab?: string) {
  await nav(page, 'Overview');
  await button(page, 'Open diagnostics').click();
  await expect(page.getByRole('heading', { name: 'Diagnostics' })).toBeVisible();
  if (tab) await button(page, tab).click();
}

export async function download(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') };
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- The caller knows the file's columns.
export async function report<Row>(page: Page, title: string): Promise<{ rows: Row[] }> {
  await nav(page, 'Reports');
  return JSON.parse((await download(page, `${title} as JSON`)).text) as { rows: Row[] };
}

/** Checks uncertain results and resumes, as a person would, until the simulation ends. */
export async function finishSimulation(page: Page) {
  for (;;) {
    const complete = page.getByText('Removal simulation complete');
    const check = button(page, 'Check results');
    await expect(complete.or(check).first()).toBeVisible({ timeout: 180_000 });
    if (await complete.isVisible()) return;
    await check.click();
    await button(page, 'Resume').click();
    await expect(page.getByText('Removal simulation running').or(complete).first()).toBeVisible();
  }
}
