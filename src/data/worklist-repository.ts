import { AppError } from '@/core/domain/errors';
import {
  BackupSchema,
  dueCheckpoint,
  hasRecords,
  MAX_EVENTS,
  MAX_WORK_ITEMS,
  RemovalSchema,
  WorkItemSchema,
  WorkReviewSchema,
  type Backup,
  type CheckpointId,
  type RecheckResult,
  type Removal,
  type TrackEvent,
  type TrackNote,
  type WorkItem,
  type WorkReview,
} from '@/core/worklist/models';
import { openTargets, SessionSchema, type Session } from '@/core/worklist/session';
import type { AppDatabase } from './db';

export interface AddResult {
  added: number;
  already: number;
}

export interface RestoreResult extends AddResult {
  /** Notes kept as they are here, because removals are recorded in them. */
  kept: number;
  /** Sessions put back. */
  sessions: number;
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

  /**
   * Puts a backup back. A note here is replaced only by a newer one, and never when a removal is
   * recorded in it: that record is history, and a file cannot rewrite it. Sessions missing here are
   * added; an open one comes back paused, or cancelled if a session is already open here.
   */
  restore(items: readonly WorkItem[], sessions: readonly Session[] = []): Promise<RestoreResult> {
    const valid = new Map(items.map((item) => [item.videoId, WorkItemSchema.parse(item)]));
    const incoming = [
      ...new Map(sessions.map((s) => [s.sessionId, SessionSchema.parse(s)])).values(),
    ];
    const { workItems, workSessions } = this.#db;
    return this.#db.transaction('rw', workItems, workSessions, async () => {
      let kept = 0;
      const result = await this.#merge([...valid.values()], (here, there) => {
        const [old, next] = [here.review?.checkedAt ?? '', there.review?.checkedAt ?? ''];
        if (next <= old) return false;
        if (hasHistory(here)) kept += 1;
        return !hasHistory(here);
      });
      const known = new Set((await workSessions.toArray()).map((s) => s.sessionId));
      let open = (await workSessions.where('state').anyOf('active', 'paused').count()) > 0;
      const fresh = incoming
        .filter((s) => !known.has(s.sessionId))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((s): Session => {
          if (s.state !== 'active' && s.state !== 'paused') return s;
          const state = open ? 'cancelled' : 'paused';
          open = true;
          return { ...s, state };
        });
      await workSessions.bulkAdd(fresh);
      return { ...result, kept, sessions: fresh.length };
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

  /**
   * Records what a person saw, or takes it back with null. Once a removal is recorded for a video, its
   * note can no longer be rewritten: that record is the history of what was done.
   */
  async review(videoId: string, review: WorkReview | null): Promise<void> {
    const valid = review && WorkReviewSchema.parse(review);
    await this.#db.transaction('rw', this.#db.workItems, async () => {
      const item = await this.#require(videoId);
      if (hasHistory(item)) {
        throw new AppError(
          'INVALID_STATE',
          'A removal is recorded for this video. Its note stays.',
        );
      }
      await this.#db.workItems.put(WorkItemSchema.parse({ ...item, review: valid }));
    });
  }

  async setBackup(videoId: string, n: number, backup: Backup): Promise<void> {
    await this.#changeTrack(videoId, n, () => ({ backup: BackupSchema.parse(backup) }));
  }

  sessions(): Promise<Session[]> {
    return this.#db.workSessions.orderBy('createdAt').toArray();
  }

  async session(sessionId: string): Promise<Session> {
    const session = await this.#db.workSessions.get(sessionId);
    if (!session) throw new AppError('NOT_FOUND', 'There is no such session.');
    return SessionSchema.parse(session);
  }

  /** Only one session may be open, so two scopes can never be worked at once. */
  async startSession(session: Session): Promise<Session> {
    const valid = SessionSchema.parse(session);
    const { workSessions } = this.#db;
    return this.#db.transaction('rw', workSessions, async () => {
      const open = await workSessions.where('state').anyOf('active', 'paused').count();
      if (open > 0) throw new AppError('INVALID_STATE', 'Finish or cancel the open session first.');
      await workSessions.add(valid);
      return valid;
    });
  }

  async setSessionState(
    sessionId: string,
    from: readonly Session['state'][],
    to: Session['state'],
    at: string,
  ): Promise<Session> {
    const { workSessions } = this.#db;
    return this.#db.transaction('rw', workSessions, async () => {
      const session = await this.session(sessionId);
      if (!from.includes(session.state)) {
        throw new AppError('INVALID_STATE', `The session is ${session.state}.`);
      }
      const next = SessionSchema.parse({ ...session, state: to, updatedAt: at });
      await workSessions.put(next);
      return next;
    });
  }

  /** Pauses whatever session is running. Used by the emergency stop. */
  async pauseActive(at: string): Promise<number> {
    const { workSessions } = this.#db;
    return this.#db.transaction('rw', workSessions, async () => {
      const active = await workSessions.where('state').equals('active').toArray();
      await workSessions.bulkPut(
        active.map((s) => ({ ...s, state: 'paused' as const, updatedAt: at })),
      );
      return active.length;
    });
  }

  /**
   * Records what the person did and saw for one track of the session. Each track is recorded once per
   * session; only an uncertain record may be settled later, with `resolve`.
   */
  async recordRemoval(
    sessionId: string,
    videoId: string,
    n: number,
    removal: Omit<Removal, 'sessionId'>,
  ): Promise<Session> {
    const valid = RemovalSchema.parse({ ...removal, sessionId });
    const { workItems, workSessions } = this.#db;
    return this.#db.transaction('rw', workItems, workSessions, async () => {
      const session = await this.session(sessionId);
      if (session.state !== 'active') {
        throw new AppError('INVALID_STATE', `The session is ${session.state}.`);
      }
      if (!session.targets.some((t) => t.videoId === videoId && t.n === n)) {
        throw new AppError('INVALID_STATE', 'This track is not in the approved scope.');
      }
      await this.#changeTrack(videoId, n, (track) => {
        if (track.removal?.sessionId === sessionId) {
          throw new AppError('INVALID_STATE', 'This track is already recorded in this session.');
        }
        if (track.removal && track.removal.outcome !== 'not-removed') {
          throw new AppError('INVALID_STATE', 'This track already has a removal recorded.');
        }
        if (track.aside === true) {
          throw new AppError('INVALID_STATE', 'This track is set aside for a closer look.');
        }
        // An earlier "it came back" stays in the history; the new removal starts fresh.
        return {
          removal: valid,
          recheck: null,
          history: append(track, {
            at: valid.at,
            what: valid.outcome,
            sessionId,
            checkpoint: null,
          }),
        };
      });
      const items = await this.list();
      const done = openTargets(session, items).length === 0;
      const next = SessionSchema.parse({
        ...session,
        state: done ? 'finished' : session.state,
        updatedAt: valid.at,
      });
      await workSessions.put(next);
      return next;
    });
  }

  /** Settles an uncertain record by looking again. Never by assuming. */
  async resolve(
    videoId: string,
    n: number,
    seen: Pick<Removal, 'absent' | 'othersUnchanged' | 'videoUnchanged' | 'at'>,
  ): Promise<void> {
    await this.#changeTrack(videoId, n, (track) => {
      if (track.removal?.outcome !== 'uncertain') {
        throw new AppError('INVALID_STATE', 'Only an uncertain record can be settled.');
      }
      const all = seen.absent && seen.othersUnchanged && seen.videoUnchanged;
      const outcome = all ? 'removed' : seen.absent ? 'uncertain' : 'not-removed';
      const removal = RemovalSchema.parse({ ...track.removal, ...seen, outcome });
      return {
        removal,
        history: append(track, {
          at: seen.at,
          what: `settled-${outcome}`,
          sessionId: removal.sessionId,
          checkpoint: null,
        }),
      };
    });
  }

  /**
   * A later look at a removed track, counted for the planned checkpoint that is due. A track that came
   * back is open again; one the person is unsure about makes the video need a look. The removal record
   * stays in the history either way.
   */
  async recheck(videoId: string, n: number, result: RecheckResult, at: string): Promise<void> {
    await this.#changeTrack(videoId, n, (track) => {
      if (track.removal?.outcome !== 'removed') {
        throw new AppError('INVALID_STATE', 'Only a removed track can be checked again.');
      }
      const checkpoint: CheckpointId = dueCheckpoint(track, at)?.id ?? 'other';
      const history = append(track, {
        at,
        what: result === 'uncertain' ? 'look-uncertain' : result,
        sessionId: track.removal.sessionId,
        checkpoint,
      });
      const recheck = { at, result, checkpoint };
      return result === 'reappeared' ? { removal: null, recheck, history } : { recheck, history };
    });
  }

  /** Sets a track aside for a closer look, or puts it back. A set-aside track is never planned. */
  async setAside(videoId: string, n: number, aside: boolean, at: string): Promise<void> {
    await this.#changeTrack(videoId, n, (track) => {
      if ((track.aside === true) === aside) {
        throw new AppError(
          'INVALID_STATE',
          aside ? 'It is set aside already.' : 'It is not set aside.',
        );
      }
      return {
        aside,
        history: append(track, {
          at,
          what: aside ? 'set-aside' : 'back-in-plan',
          sessionId: null,
          checkpoint: null,
        }),
      };
    });
  }

  async #require(videoId: string): Promise<WorkItem> {
    const item = await this.#db.workItems.get(videoId);
    if (!item) throw new AppError('NOT_FOUND', 'This video is not in the work list.');
    return WorkItemSchema.parse(item);
  }

  async #changeTrack(
    videoId: string,
    n: number,
    change: (track: TrackNote) => Partial<TrackNote>,
  ): Promise<void> {
    await this.#db.transaction('rw', this.#db.workItems, async () => {
      const item = await this.#require(videoId);
      const tracks = item.review?.tracks ?? [];
      const track = tracks.find((t) => t.n === n);
      if (!item.review || !track) throw new AppError('NOT_FOUND', 'This track is not listed.');
      const next = tracks.map((t) => (t === track ? { ...t, ...change(t) } : t));
      await this.#db.workItems.put(
        WorkItemSchema.parse({ ...item, review: { ...item.review, tracks: next } }),
      );
    });
  }

  async remove(videoId: string): Promise<number> {
    const item = await this.#db.workItems.get(videoId);
    if (item && hasHistory(item)) {
      throw new AppError('INVALID_STATE', 'A removal is recorded for this video. It stays listed.');
    }
    const count = await this.#db.workItems.where('videoId').equals(videoId).count();
    await this.#db.workItems.delete(videoId);
    return count;
  }

  /** Empties the list. Refused while a session is open, so its record cannot vanish under it. */
  clear(): Promise<number> {
    const { workItems, workSessions } = this.#db;
    return this.#db.transaction('rw', workItems, workSessions, async () => {
      if ((await workSessions.where('state').anyOf('active', 'paused').count()) > 0) {
        throw new AppError('INVALID_STATE', 'Finish or cancel the open session first.');
      }
      const count = await workItems.count();
      await workItems.clear();
      await workSessions.clear();
      return count;
    });
  }
}

const hasHistory = hasRecords;

function append(track: TrackNote, event: TrackEvent): TrackEvent[] {
  const history = track.history ?? [];
  if (history.length >= MAX_EVENTS) {
    throw new AppError(
      'INVALID_STATE',
      'This track’s history is full. Save a backup and ask for help.',
    );
  }
  return [...history, event];
}
