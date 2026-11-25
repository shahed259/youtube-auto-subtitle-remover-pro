import { AppError } from '@/core/domain/errors';
import { StudioContextSchema, type StudioContext } from '@/core/domain/studio-context';
import type { StudioConnection } from '@/core/studio/connection';
import { READ_CONTEXT } from '@/core/messaging/content-protocol';

/**
 * How far the extension gets towards the tab the user is looking at. Asks only for the page address,
 * and never opens, navigates or changes a tab.
 */
export async function readStudioConnection(): Promise<StudioConnection> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  // Without the `tabs` permission, `url` is only populated for hosts we hold permission for.
  if (tab?.id === undefined || !tab.url?.startsWith('https://studio.youtube.com/')) {
    return { state: 'no-studio-tab' };
  }
  let raw: unknown;
  try {
    raw = await chrome.tabs.sendMessage(tab.id, READ_CONTEXT);
  } catch {
    return { state: 'no-answer' };
  }
  const parsed = StudioContextSchema.safeParse(raw);
  return parsed.success
    ? { state: 'page-detected', context: parsed.data }
    : { state: 'unreadable' };
}

const UNAVAILABLE: Record<Exclude<StudioConnection['state'], 'page-detected'>, string> = {
  'no-studio-tab': 'The active tab is not YouTube Studio.',
  'no-answer': 'Reload the YouTube Studio tab to connect.',
  unreadable: 'YouTube Studio returned an unreadable context.',
};

export async function readStudioContext(): Promise<StudioContext> {
  const connection = await readStudioConnection();
  if (connection.state === 'page-detected') return connection.context;
  throw new AppError('STUDIO_UNAVAILABLE', UNAVAILABLE[connection.state]);
}
