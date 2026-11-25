import { toCsv } from '@/core/reporting/csv';
import { z } from '@/core/zod';
import { MAX_WORK_ITEMS, WorkItemSchema, workStateOf, type WorkItem } from './models';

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
  'how_they_know',
  'automatic_languages',
  'checked_at',
  'classification',
  'may_be_removed',
] as const;

/** For a spreadsheet. Says on every row that nothing is confirmed. */
export const workCsv = (items: readonly WorkItem[]): string =>
  toCsv(
    COLUMNS,
    items.map((item) => [
      item.videoId,
      workStateOf(item),
      item.review?.finding ?? null,
      item.review?.basis ?? null,
      item.review?.languages.join(' ') ?? null,
      item.review?.checkedAt ?? null,
      'UNKNOWN',
      false,
    ]),
  );
