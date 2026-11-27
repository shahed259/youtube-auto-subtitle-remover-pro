import { toCsv } from '@/core/reporting/csv';
import { z } from '@/core/zod';
import {
  MAX_WORK_ITEMS,
  WorkItemSchema,
  workStateOf,
  type TrackNote,
  type WorkItem,
} from './models';
import type { Target } from './session';

/** Everything in the list, so that it can be put back after a reinstall. */
export const WorkBackupSchema = z.strictObject({
  schema: z.literal(1),
  kind: z.literal('work-list'),
  note: z.literal('What a person saw. Not verified, and not permission to remove anything.'),
  savedAt: z.iso.datetime(),
  items: z.array(WorkItemSchema).max(MAX_WORK_ITEMS),
});
export type WorkBackup = z.infer<typeof WorkBackupSchema>;

export const MAX_BACKUP_BYTES = 10_000_000;

export function backupOf(items: readonly WorkItem[], savedAt: string): string {
  const backup: WorkBackup = {
    schema: 1,
    kind: 'work-list',
    note: 'What a person saw. Not verified, and not permission to remove anything.',
    savedAt,
    items: [...items],
  };
  return `${JSON.stringify(backup, null, 1)}\n`;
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
