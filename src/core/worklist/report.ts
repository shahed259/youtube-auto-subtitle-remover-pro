import { toCsv } from '@/core/reporting/csv';
import { z } from '@/core/zod';
import {
  MAX_WORK_ITEMS,
  WorkItemSchema,
  workStateOf,
  type TrackNote,
  type WorkItem,
} from './models';
import { sessionHistory, summarize } from './dashboard';
import { MAX_SESSIONS, SessionSchema, type Session, type Target } from './session';

const NOTE = 'What a person saw. Not verified, and not permission to remove anything.';

/** Everything in the list, so that it can be put back after a reinstall. */
const BackupV1Schema = z.strictObject({
  schema: z.literal(1),
  kind: z.literal('work-list'),
  note: z.literal(NOTE),
  savedAt: z.iso.datetime(),
  items: z.array(WorkItemSchema).max(MAX_WORK_ITEMS),
});
/** Since 0.11.0, with the sessions, so that removal records keep their approved scopes. */
const BackupV2Schema = BackupV1Schema.extend({
  schema: z.literal(2),
  sessions: z.array(SessionSchema).max(MAX_SESSIONS),
});
export const WorkBackupSchema = z.discriminatedUnion('schema', [BackupV1Schema, BackupV2Schema]);
export type WorkBackup = z.infer<typeof WorkBackupSchema>;

export const MAX_BACKUP_BYTES = 50_000_000;

export function backupOf(
  items: readonly WorkItem[],
  sessions: readonly Session[],
  savedAt: string,
): string {
  const backup: WorkBackup = {
    schema: 2,
    kind: 'work-list',
    note: NOTE,
    savedAt,
    items: [...items],
    sessions: [...sessions],
  };
  return `${JSON.stringify(backup, null, 1)}\n`;
}

/**
 * A report to read or process elsewhere: the summary, every session, and every track with its
 * history. Every number is a person's record on real videos; none is a demo or simulated result, and
 * none is verified by the extension.
 */
export function reportJson(
  items: readonly WorkItem[],
  sessions: readonly Session[],
  { savedAt, appVersion }: { savedAt: string; appVersion: string },
): string {
  const report = {
    schema: 1,
    kind: 'work-list-report',
    appVersion,
    savedAt,
    source: 'live',
    recordedBy: 'person',
    verifiedByExtension: false,
    simulated: false,
    summary: summarize(items, savedAt),
    sessions: sessionHistory(sessions, items),
    videos: items.map((item) => ({
      videoId: item.videoId,
      state: workStateOf(item),
      finding: item.review?.finding ?? null,
      checkedAt: item.review?.checkedAt ?? null,
      tracks: item.review?.tracks ?? [],
    })),
  };
  return `${JSON.stringify(report, null, 1)}\n`;
}

/** Null if it is anything other than an undamaged backup. */
export function readBackup(text: string): WorkBackup | null {
  if (text.length > MAX_BACKUP_BYTES) return null;
  try {
    const parsed = WorkBackupSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const COLUMNS = [
  'video_id',
  'state',
  'what_a_person_saw',
  'tracks',
  'removed_and_checked',
  'not_removed',
  'not_sure',
  'came_back',
  'checked_at',
] as const;

const count = (item: WorkItem, test: (t: TrackNote) => boolean) =>
  (item.review?.tracks ?? []).filter(test).length;

/** One row per video. "Removed" always means: removed by a person, and checked by that person. */
export const workCsv = (items: readonly WorkItem[]): string =>
  toCsv(
    COLUMNS,
    items.map((item) => [
      item.videoId,
      workStateOf(item),
      item.review?.finding ?? null,
      item.review?.tracks?.length ?? null,
      count(item, (t) => t.removal?.outcome === 'removed'),
      count(item, (t) => t.removal?.outcome === 'not-removed'),
      count(item, (t) => t.removal?.outcome === 'uncertain'),
      count(item, (t) => t.recheck?.result === 'reappeared'),
      item.review?.checkedAt ?? null,
    ]),
  );

const TRACK_COLUMNS = [
  'video_id',
  'track',
  'language',
  'kind',
  'label',
  'backup',
  'outcome',
  'gone_after_reload',
  'others_unchanged',
  'video_unchanged',
  'recorded_at',
  'session_id',
  'later_look',
  'later_look_at',
  'later_look_point',
  'set_aside',
  'records',
  'checked_by',
] as const;

/** One row per track, with every check the person made. */
export const tracksCsv = (items: readonly WorkItem[]): string =>
  toCsv(
    TRACK_COLUMNS,
    items.flatMap((item) =>
      (item.review?.tracks ?? []).map((t) => [
        item.videoId,
        t.n,
        t.language,
        t.kind,
        t.label,
        t.backup,
        t.removal?.outcome ?? null,
        t.removal?.absent ?? null,
        t.removal?.othersUnchanged ?? null,
        t.removal?.videoUnchanged ?? null,
        t.removal?.at ?? null,
        t.removal?.sessionId ?? null,
        t.recheck?.result ?? null,
        t.recheck?.at ?? null,
        t.recheck?.checkpoint ?? null,
        t.aside === true,
        t.history?.length ?? 0,
        t.removal ? 'person' : null,
      ]),
    ),
  );

/** A scope before approval: exactly the tracks it would cover. */
export function planCsv(targets: readonly Target[], items: readonly WorkItem[]): string {
  const byId = new Map(items.map((item) => [item.videoId, item]));
  return toCsv(
    ['video_id', 'track', 'language', 'kind', 'label', 'backup'],
    targets.map(({ videoId, n }) => {
      const t = byId.get(videoId)?.review?.tracks?.find((track) => track.n === n);
      return [
        videoId,
        n,
        t?.language ?? null,
        t?.kind ?? null,
        t?.label ?? null,
        t?.backup ?? null,
      ];
    }),
  );
}
