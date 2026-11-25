import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect } from './fixtures';

export const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();

export const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

export const settled = async (page: Page) =>
  Number(await page.getByRole('progressbar').first().getAttribute('aria-valuenow'));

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
