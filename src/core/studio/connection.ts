import { StudioContextSchema } from '@/core/domain/studio-context';
import { z } from '@/core/zod';

/** Changes whenever the shape below does, so an answer from another build is never misread. */
export const CONNECTION_PROTOCOL = 2;

export const ScriptStateSchema = z.enum([
  'not-checked',
  'connected',
  'loading',
  /** Nothing in the tab listens: it was open before the extension was installed or reloaded. */
  'no-receiver',
  /** Something listened and went away without answering. */
  'no-reply',
  'timed-out',
  'unreadable',
  'other-build',
  /** The content script and Chrome named different addresses, so it is not believed. */
  'address-changed',
]);
export type ScriptState = z.infer<typeof ScriptStateSchema>;

/**
 * How far the browser connection gets, one fact per field. It says nothing about who is signed in,
 * what that account may do, or whether anything on the page may be read.
 */
export const StudioConnectionSchema = z.strictObject({
  protocol: z.literal(CONNECTION_PROTOCOL),
  /** Build of the background that answered. */
  build: z.string().min(1).max(20),
  siteAccess: z.boolean(),
  /** The manifest Chrome loaded lists the content script for Studio. */
  registered: z.boolean(),
  tab: z.enum(['not-checked', 'none', 'in-background', 'in-front']),
  /** From Chrome's own record of the tab in front; needs site access, not the content script. */
  address: StudioContextSchema.nullable(),
  script: ScriptStateSchema,
});
export type StudioConnection = z.infer<typeof StudioConnectionSchema>;

export type ConnectionState =
  | 'no-site-access'
  | 'not-registered'
  | 'no-studio-tab'
  | 'in-background'
  | Exclude<ScriptState, 'not-checked'>;

/** The first thing that stands in the way, or `connected`. */
export function connectionState(connection: StudioConnection): ConnectionState {
  if (!connection.siteAccess) return 'no-site-access';
  if (!connection.registered) return 'not-registered';
  if (connection.tab === 'in-background') return 'in-background';
  if (connection.tab !== 'in-front') return 'no-studio-tab';
  return connection.script === 'not-checked' ? 'no-reply' : connection.script;
}

export interface ConnectionText {
  title: string;
  /** What the user can do about it. */
  next: string | null;
}

export const CONNECTION_TEXT: Record<ConnectionState, ConnectionText> = {
  'no-site-access': {
    title: 'Chrome is not letting this extension see YouTube Studio.',
    next: 'At chrome://extensions, open Details for this extension and allow studio.youtube.com under Site access.',
  },
  'not-registered': {
    title: 'Chrome loaded this extension without its content script.',
    next: 'Reload the extension at chrome://extensions. If this stays, report it.',
  },
  'no-studio-tab': {
    title: 'YouTube Studio is not open.',
    next: 'Open studio.youtube.com. If a sign-in page appears, sign in first.',
  },
  'in-background': {
    title: 'YouTube Studio is open, but not in front.',
    next: 'Click the YouTube Studio tab.',
  },
  loading: {
    title: 'The YouTube Studio tab is still loading.',
    next: 'Wait for it to finish, then check again.',
  },
  'no-receiver': {
    title: 'The content script is not running in this YouTube Studio tab.',
    next: 'Save any work there and reload the tab. Chrome adds the script only when a page loads, so a tab opened before the extension was installed or reloaded does not have it.',
  },
  'no-reply': {
    title: 'The content script stopped before it answered.',
    next: 'Check again. If this stays, reload the YouTube Studio tab.',
  },
  'timed-out': {
    title: 'The YouTube Studio tab did not answer in time.',
    next: 'The tab may be busy or frozen. Check again, then reload the tab.',
  },
  unreadable: {
    title: 'The YouTube Studio tab gave an unreadable answer.',
    next: 'Reload the YouTube Studio tab. If this stays, report it.',
  },
  'other-build': {
    title: 'The YouTube Studio tab runs another build of this extension.',
    next: 'Reload the extension at chrome://extensions, then reload the YouTube Studio tab.',
  },
  'address-changed': {
    title: 'The page changed while it was being checked.',
    next: 'Check again.',
  },
  connected: { title: 'Connected to a YouTube Studio tab.', next: null },
};

/** Why a check gave no result at all. */
export type CheckProblem = 'outdated-background' | 'no-background';

export const PROBLEM_TEXT: Record<CheckProblem, ConnectionText> = {
  'outdated-background': {
    title: 'This panel and the extension’s background are different builds.',
    next: 'Reload the extension at chrome://extensions, reload the YouTube Studio tab, and open this panel again.',
  },
  'no-background': {
    title: 'The extension’s background did not answer.',
    next: 'Close and reopen this panel. If this stays, reload the extension at chrome://extensions.',
  },
};

export const sentence = ({ title, next }: ConnectionText): string =>
  next ? `${title} ${next}` : title;
