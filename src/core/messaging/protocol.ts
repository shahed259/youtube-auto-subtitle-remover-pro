import { z } from '@/core/zod';
import { ErrorCodeSchema } from '@/core/domain/errors';
import { SettingsPatchSchema, SettingsSchema } from '@/core/domain/models';
import { ApprovedPlanSchema, JobScopeSchema, JobSchema } from '@/core/queue/models';
import { StudioContextSchema } from '@/core/domain/studio-context';
import { LIVE_VIDEO_ID } from '@/core/domain/ids';
import { BasisSchema } from '@/core/evidence/observation';
import { StudioConnectionSchema } from '@/core/studio/connection';
import {
  BackupSchema,
  FindingSchema,
  LanguageCodeSchema,
  MAX_LANGUAGES,
  MAX_TRACKS,
  MAX_WORK_ITEMS,
  RecheckResultSchema,
  TrackKindSchema,
  WorkItemSchema,
} from '@/core/worklist/models';
import {
  MAX_SESSIONS,
  ScopeSchema,
  SessionFilterSchema,
  SessionSchema,
} from '@/core/worklist/session';

const jobId = z.uuid();
const videoId = z.string().regex(LIVE_VIDEO_ID);
const sessionId = z.uuid();
const n = z.int().min(1).max(MAX_TRACKS);
/** What the person checked after reloading the page. */
const seen = {
  absent: z.boolean(),
  othersUnchanged: z.boolean(),
  videoUnchanged: z.boolean(),
};

/** Commands the side panel may send to the service worker. There is no removal command. */
export const CommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('system.status') }),
  z.strictObject({ type: z.literal('settings.update'), patch: SettingsPatchSchema }),
  z.strictObject({ type: z.literal('safety.engageStop') }),
  z.strictObject({ type: z.literal('safety.releaseStop') }),
  z.strictObject({ type: z.literal('demo.load'), count: z.int().min(1).max(10_000) }),
  z.strictObject({ type: z.literal('demo.clear') }),
  z.strictObject({ type: z.literal('logs.clear') }),
  z.strictObject({ type: z.literal('studio.context') }),
  z.strictObject({ type: z.literal('studio.connection') }),
  /** Deletes everything stored on this device except settings. Demo data only. */
  z.strictObject({ type: z.literal('data.erase') }),
  /** Lets the panel put its own failures into Activity. Redacted like every entry. */
  z.strictObject({
    type: z.literal('panel.reportError'),
    where: z.string().max(40),
    name: z.string().max(80),
    message: z.string().max(300),
  }),
  z.strictObject({
    type: z.literal('jobs.create'),
    requestId: z.uuid(),
    channelId: z.string().min(1).max(100),
    scope: JobScopeSchema,
  }),
  /** Demo data only. The plan is what the user approved; it is recomputed and must match. */
  z.strictObject({
    type: z.literal('simulation.create'),
    requestId: z.uuid(),
    channelId: z.string().min(1).max(100),
    plan: ApprovedPlanSchema,
  }),
  z.strictObject({ type: z.literal('jobs.pause'), jobId }),
  z.strictObject({ type: z.literal('jobs.resume'), jobId }),
  z.strictObject({ type: z.literal('jobs.cancel'), jobId }),
  z.strictObject({ type: z.literal('jobs.retryFailed'), jobId }),
  z.strictObject({ type: z.literal('jobs.reconcile'), jobId }),
  z.strictObject({ type: z.literal('jobs.acknowledge'), jobId }),
  /** Deletes local history only. */
  z.strictObject({ type: z.literal('jobs.forget'), jobId }),
  /** The user's notes about real videos. None of these reads or changes anything on YouTube. */
  z.strictObject({
    type: z.literal('worklist.add'),
    videoIds: z.array(videoId).min(1).max(MAX_WORK_ITEMS),
  }),
  z.strictObject({ type: z.literal('worklist.addOpenVideo') }),
  z.strictObject({
    type: z.literal('worklist.restore'),
    items: z.array(WorkItemSchema).max(MAX_WORK_ITEMS),
    /** From backups made with 0.11.0 or later. */
    sessions: z.array(SessionSchema).max(MAX_SESSIONS).optional(),
  }),
  z.strictObject({
    type: z.literal('worklist.review'),
    videoId,
    finding: FindingSchema,
    basis: BasisSchema,
    languages: z.array(LanguageCodeSchema).max(MAX_LANGUAGES),
    tracks: z
      .array(
        z.strictObject({
          n,
          language: LanguageCodeSchema,
          kind: TrackKindSchema,
          label: z.string().max(60),
          backup: BackupSchema.nullable(),
        }),
      )
      .max(MAX_TRACKS),
  }),
  z.strictObject({ type: z.literal('worklist.undo'), videoId }),
  z.strictObject({ type: z.literal('worklist.remove'), videoId }),
  z.strictObject({ type: z.literal('worklist.clear') }),
  /** Remembers which page of a video the user works on, from the page in front. */
  z.strictObject({ type: z.literal('worklist.useOpenPage') }),
  /** Ties the list to the channel whose Studio page is in front. A hint, never proof. */
  z.strictObject({ type: z.literal('worklist.bindChannel') }),
  z.strictObject({ type: z.literal('worklist.setBackup'), videoId, n, backup: BackupSchema }),
  /**
   * Approves a scope for removing tracks by hand in Studio. The extension removes nothing: it records
   * what the person did and checked. The scope is recomputed and must match what was shown.
   */
  z.strictObject({
    type: z.literal('worklist.startSession'),
    kind: z.enum(['pilot', 'batch']),
    filter: SessionFilterSchema,
    expected: ScopeSchema,
  }),
  z.strictObject({ type: z.literal('worklist.pauseSession'), sessionId }),
  z.strictObject({ type: z.literal('worklist.resumeSession'), sessionId }),
  z.strictObject({ type: z.literal('worklist.cancelSession'), sessionId }),
  z.strictObject({
    type: z.literal('worklist.recordRemoval'),
    sessionId,
    videoId,
    n,
    outcome: z.enum(['removed', 'not-removed', 'uncertain']),
    ...seen,
  }),
  z.strictObject({ type: z.literal('worklist.resolve'), videoId, n, ...seen }),
  z.strictObject({
    type: z.literal('worklist.recheck'),
    videoId,
    n,
    result: RecheckResultSchema,
  }),
  /** Sets a track aside for a closer look, or puts it back in the plan. */
  z.strictObject({ type: z.literal('worklist.setAside'), videoId, n, aside: z.boolean() }),
]);
export type Command = z.infer<typeof CommandSchema>;
export type CommandType = Command['type'];

const SafetyVerdictSchema = z.strictObject({
  removalAllowed: z.boolean(),
  gates: z.array(
    z.strictObject({
      id: z.enum([
        'implementation',
        'emergency-stop',
        'mode',
        'channel',
        'authorization',
        'capability',
      ]),
      label: z.string(),
      passed: z.boolean(),
      reason: z.string(),
    }),
  ),
});

const AddedSchema = z.strictObject({
  added: z.int().nonnegative(),
  already: z.int().nonnegative(),
});
const CountSchema = z.strictObject({ count: z.int().nonnegative() });
const RestoredSchema = AddedSchema.extend({
  kept: z.int().nonnegative(),
  sessions: z.int().nonnegative(),
});

export const ResultSchemas = {
  'system.status': z.strictObject({
    version: z.string(),
    settings: SettingsSchema,
    safety: SafetyVerdictSchema,
  }),
  'settings.update': SettingsSchema,
  'safety.engageStop': SettingsSchema,
  'safety.releaseStop': SettingsSchema,
  'demo.load': CountSchema,
  'demo.clear': CountSchema,
  'logs.clear': CountSchema,
  'studio.context': StudioContextSchema,
  'studio.connection': StudioConnectionSchema,
  'data.erase': CountSchema,
  'panel.reportError': CountSchema,
  'jobs.create': JobSchema,
  'simulation.create': JobSchema,
  'jobs.pause': JobSchema,
  'jobs.resume': JobSchema,
  'jobs.cancel': JobSchema,
  'jobs.retryFailed': JobSchema,
  'jobs.reconcile': JobSchema,
  'jobs.acknowledge': JobSchema,
  'jobs.forget': CountSchema,
  'worklist.add': AddedSchema,
  'worklist.addOpenVideo': AddedSchema,
  'worklist.restore': RestoredSchema,
  'worklist.review': CountSchema,
  'worklist.undo': CountSchema,
  'worklist.remove': CountSchema,
  'worklist.clear': CountSchema,
  'worklist.useOpenPage': SettingsSchema,
  'worklist.bindChannel': SettingsSchema,
  'worklist.setBackup': CountSchema,
  'worklist.startSession': SessionSchema,
  'worklist.pauseSession': SessionSchema,
  'worklist.resumeSession': SessionSchema,
  'worklist.cancelSession': SessionSchema,
  'worklist.recordRemoval': SessionSchema,
  'worklist.resolve': CountSchema,
  'worklist.recheck': CountSchema,
  'worklist.setAside': CountSchema,
} as const satisfies Record<CommandType, z.ZodType>;
export type CommandResult<T extends CommandType> = z.infer<(typeof ResultSchemas)[T]>;

export const ResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), data: z.unknown() }),
  z.strictObject({
    ok: z.literal(false),
    error: z.strictObject({ code: ErrorCodeSchema, message: z.string() }),
  }),
]);
export type Response = z.infer<typeof ResponseSchema>;
