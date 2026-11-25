import { AppError } from '@/core/domain/errors';
import {
  MAX_WORK_ITEMS,
  WorkItemSchema,
  WorkReviewSchema,
  type WorkItem,
  type WorkReview,
} from '@/core/worklist/models';
import type { AppDatabase } from './db';

export interface AddResult {
  added: number;
  already: number;
}

/** The user's notes about real videos. Kept apart from demo data, and never read by a job. */
export class WorklistRepository {
  readonly #db: AppDatabase;
  constructor(db: AppDatabase) {
    this.#db = db;
  }

  /** In the order they were added. */
  async list(): Promise<WorkItem[]> {
    const rows = await this.#db.workItems.orderBy('[addedAt+videoId]').toArray();
    // A damaged note is left out here and reported by the check of saved data.
    return rows.flatMap((row) => {
      const parsed = WorkItemSchema.safeParse(row);
      return parsed.success ? [parsed.data] : [];
    });
  }

  /** Never touches a video that is already there, so notes cannot be lost by adding a list again. */
  add(videoIds: readonly string[], addedAt: string): Promise<AddResult> {
    const items = [...new Set(videoIds)].map((videoId): WorkItem =>
      WorkItemSchema.parse({ videoId, source: 'live', addedAt, review: null }),
    );
    return this.#merge(items, () => false);
  }

  /** Puts a backup back. A note here is replaced only by a newer one. */
  restore(items: readonly WorkItem[]): Promise<AddResult> {
    const valid = new Map(items.map((item) => [item.videoId, WorkItemSchema.parse(item)]));
    return this.#merge([...valid.values()], (here, there) => {
      const [old, next] = [here.review?.checkedAt ?? '', there.review?.checkedAt ?? ''];
      return next > old;
    });
  }

  #merge(
    items: readonly WorkItem[],
    replaces: (here: WorkItem, there: WorkItem) => boolean,
  ): Promise<AddResult> {
    const { workItems } = this.#db;
    return this.#db.transaction('rw', workItems, async () => {
      const existing = await workItems.bulkGet(items.map((item) => item.videoId));
      const fresh = items.filter((_item, i) => existing[i] === undefined);
      if ((await workItems.count()) + fresh.length > MAX_WORK_ITEMS) {
        throw new AppError('INVALID_STATE', 'The work list can hold 10,000 videos at most.');
      }
      const newer = items.filter((item, i) => {
        const here = existing[i];
        return here !== undefined && replaces(here, item);
      });
      await workItems.bulkPut([...fresh, ...newer]);
      return {
        added: fresh.length + newer.length,
        already: items.length - fresh.length - newer.length,
      };
    });
  }

  /** Records what a person saw, or takes it back with null. */
  async review(videoId: string, review: WorkReview | null): Promise<void> {
    const valid = review && WorkReviewSchema.parse(review);
    await this.#db.transaction('rw', this.#db.workItems, async () => {
      const item = await this.#db.workItems.get(videoId);
      if (!item) throw new AppError('NOT_FOUND', 'This video is not in the work list.');
      await this.#db.workItems.put(WorkItemSchema.parse({ ...item, review: valid }));
    });
  }

  async remove(videoId: string): Promise<number> {
    const count = await this.#db.workItems.where('videoId').equals(videoId).count();
    await this.#db.workItems.delete(videoId);
    return count;
  }

  clear(): Promise<number> {
    return this.#db.transaction('rw', this.#db.workItems, async () => {
      const count = await this.#db.workItems.count();
      await this.#db.workItems.clear();
      return count;
    });
  }
}
