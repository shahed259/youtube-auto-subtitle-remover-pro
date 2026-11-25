import { AppError } from '@/core/domain/errors';
import { StudioContextSchema, type StudioContext } from '@/core/domain/studio-context';
import { parseStudioUrl } from '@/core/domain/studio-url';
import { CONTENT_PROTOCOL, READ_CONTEXT } from '@/core/messaging/content-protocol';
import {
  CONNECTION_PROTOCOL,
  CONNECTION_TEXT,
  connectionState,
  sentence,
  type ScriptState,
  type StudioConnection,
} from '@/core/studio/connection';
import { z } from '@/core/zod';
import { STUDIO_MATCH } from '@/manifest/manifest';

const AnswerSchema = z.object({ protocol: z.unknown(), build: z.unknown() });
const ContentAnswerSchema = z.strictObject({
  protocol: z.literal(CONTENT_PROTOCOL),
  build: z.literal(__BUILD_ID__),
  context: StudioContextSchema,
});

const ANSWER_TIMEOUT_MS = 2_000;
/** A page that has just finished loading may need a moment before the script listens. */
const ATTEMPTS = 3;
const RETRY_MS = 250;

type StudioTab = chrome.tabs.Tab & { id: number; url: string };
interface Seen {
  tab: StudioTab;
  address: StudioContext;
}

/** The tab the user is looking at, if it is Studio. Its `url` is only there with site access. */
async function studioInFront(): Promise<Seen | null> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined || tab.url === undefined) return null;
  const address = parseStudioUrl(tab.url);
  return address && { tab: { ...tab, id: tab.id, url: tab.url }, address };
}

function isRegistered(): boolean {
  const { content_scripts: scripts = [] } = chrome.runtime.getManifest();
  return scripts.some(
    ({ matches, js }) => matches?.includes(STUDIO_MATCH) && js?.[0] === 'studio.js',
  );
}

/**
 * How far the browser connection gets towards the tab the user is looking at. Asks only for the page
 * address, and never opens, reloads, navigates or changes a tab.
 */
export async function readStudioConnection(): Promise<StudioConnection> {
  const base = {
    protocol: CONNECTION_PROTOCOL,
    build: __BUILD_ID__,
    registered: isRegistered(),
    address: null,
    script: 'not-checked',
  } as const;
  // Only a question. The extension never asks for access it was not given.
  if (!(await chrome.permissions.contains({ origins: [STUDIO_MATCH] }))) {
    return { ...base, siteAccess: false, tab: 'not-checked' };
  }
  for (let attempt = 1; ; attempt += 1) {
    const seen = await studioInFront();
    if (!seen) {
      const elsewhere = await chrome.tabs.query({ url: STUDIO_MATCH });
      const tab = elsewhere.length > 0 ? 'in-background' : 'none';
      return { ...base, siteAccess: true, tab };
    }
    const script = await askScript(seen);
    const now = await studioInFront();
    // Reported only if the user is still there, so nothing describes a page they have left.
    const settled = now?.tab.id === seen.tab.id && same(now.address, seen.address);
    const again = !settled || script === 'no-receiver' || script === 'address-changed';
    if (again && attempt < ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      continue;
    }
    if (!settled) {
      return { ...base, siteAccess: true, tab: 'in-front', script: 'address-changed' };
    }
    const loading = script !== 'connected' && now.tab.status === 'loading';
    return {
      ...base,
      siteAccess: true,
      tab: 'in-front',
      address: now.address,
      script: loading ? 'loading' : script,
    };
  }
}

async function askScript({ tab, address }: Seen): Promise<ScriptState> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ANSWER_TIMEOUT_MS);
  });
  let raw: unknown;
  try {
    raw = await Promise.race([chrome.tabs.sendMessage(tab.id, READ_CONTEXT, { frameId: 0 }), late]);
  } catch (error) {
    return /receiving end does not exist/i.test(String(error)) ? 'no-receiver' : 'no-reply';
  } finally {
    clearTimeout(timer);
  }
  if (raw === 'late') return 'timed-out';
  const answer = AnswerSchema.safeParse(raw);
  if (!answer.success) return 'unreadable';
  const { protocol, build } = answer.data;
  if (typeof build === 'string' && (protocol !== CONTENT_PROTOCOL || build !== __BUILD_ID__)) {
    return 'other-build';
  }
  const parsed = ContentAnswerSchema.safeParse(raw);
  if (!parsed.success) return 'unreadable';
  // Chrome's own record must agree, so a stale or wrong answer never counts as connected.
  return same(parsed.data.context, address) ? 'connected' : 'address-changed';
}

function same(a: StudioContext, b: StudioContext): boolean {
  return a.channelId === b.channelId && a.videoId === b.videoId && a.section === b.section;
}

export async function readStudioContext(): Promise<StudioContext> {
  const connection = await readStudioConnection();
  const state = connectionState(connection);
  if (state === 'connected' && connection.address) return connection.address;
  throw new AppError('STUDIO_UNAVAILABLE', sentence(CONNECTION_TEXT[state]));
}
