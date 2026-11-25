import { z } from '@/core/zod';
import { ErrorCodeSchema } from '@/core/domain/errors';
import { SettingsPatchSchema, SettingsSchema } from '@/core/domain/models';
import { ApprovedPlanSchema, JobScopeSchema, JobSchema } from '@/core/queue/models';
import { StudioContextSchema } from '@/core/domain/studio-context';
import { StudioConnectionSchema } from '@/core/studio/connection';

const jobId = z.uuid();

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

const CountSchema = z.strictObject({ count: z.int().nonnegative() });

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
