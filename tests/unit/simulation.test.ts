import { describe, expect, it, vi } from 'vitest';
import { pickScenario, SCENARIOS } from '@/adapters/mock/caption-scenarios';
import { MockRemover, NO_REMOVAL_FAULTS, type RemovalFaults } from '@/adapters/mock/mock-remover';
import { MemorySimState } from '@/adapters/mock/sim-state';
import { createRouter } from '@/background/router';
import type { Services } from '@/background/services';
import type { CaptionObservation } from '@/core/classification/evidence';
import type { Command } from '@/core/messaging/protocol';
import { JobSchema, type ApprovedPlan, type Job } from '@/core/queue/models';
import { buildPlan, isIdentified } from '@/core/removal/plan';
import { simulationAllowed } from '@/core/safety/gates';
import type { AppDatabase } from '@/data/db';
import { gate, ProbeAdapter, until } from './helpers/queue';
import { testServices } from './helpers/services';

const channelId = 'mock:channel-0001';

/** Ground truth from the demo's own definition, not from the classifier. */
function kindOf(trackRef: string): string | null {
  const [, index, n] = /video-(\d{6})\/track-(\d+)$/.exec(trackRef) ?? [];
  return SCENARIOS[pickScenario(Number(index))][Number(n) - 1]?.trackKind ?? null;
}

interface Setup {
  size?: number;
  faults?: Partial<RemovalFaults>;
  db?: AppDatabase;
}

function open({ faults, db }: Setup = {}) {
  let adapter = new ProbeAdapter(10_000);
  const removals: string[] = [];
  const made = testServices(
    {
      getReadAdapter: (_source, simState) => {
        const probe = new ProbeAdapter(10_000, { simState });
        probe.hook = adapter.hook;
        adapter = probe;
        return probe;
      },
      getSimulatedRemover: (simState) => {
        const inner = new MockRemover(simState, { ...NO_REMOVAL_FAULTS, ...faults });
        return {
          source: 'mock',
          removeTrack: (videoId, ref) => {
            removals.push(ref);
            return inner.removeTrack(videoId, ref);
          },
        };
      },
    },
    db,
  );
  const dispatch = createRouter(made.services);
  const send = async (command: Command) => {
    const response = await dispatch(command, true);
    if (!response.ok) throw new Error(response.error.code);
    return response.data;
  };
  const setHook = (hook: ProbeAdapter['hook']) => {
    adapter.hook = hook;
  };
  return { ...made, send, dispatch, removals, setHook };
}

type Env = ReturnType<typeof open>;

async function audited(setup: Setup = {}) {
  const env = open(setup);
  await env.send({ type: 'demo.load', count: setup.size ?? 40 });
  await env.send({
    type: 'jobs.create',
    requestId: crypto.randomUUID(),
    channelId,
    scope: 'all',
  });
  await env.services.queue.idle();
  return env;
}

async function planOf(services: Services, languages: string[] | null = null) {
  const { videos, tracks } = await services.inventory.planInputs(channelId);
  const plan = buildPlan(videos, tracks, languages);
  if (!plan.approval) throw new Error('Nothing to simulate');
  return { ...plan, approval: plan.approval };
}

async function simulate(env: Env, plan?: ApprovedPlan): Promise<Job> {
  const approved = plan ?? (await planOf(env.services)).approval;
  return JobSchema.parse(
    await env.send({
      type: 'simulation.create',
      requestId: crypto.randomUUID(),
      channelId,
      plan: approved,
    }),
  );
}

/** Runs to the end, checking uncertain items whenever the job pauses for that. */
async function runToEnd({ services, send }: Env, jobId: string) {
  let checks = 0;
  for (;;) {
    await services.queue.idle();
    const job = await services.jobs.require(jobId);
    if (job.state !== 'paused') return { job, checks };
    expect(job.pauseReason).toBe('needs-reconciliation');
    checks += 1;
    await send({ type: 'jobs.reconcile', jobId });
    await send({ type: 'jobs.resume', jobId });
  }
}

/** Every removal was a real demo track that the approved plan named, whatever its kind. */
async function assertOnlyPlanned({ db, removals }: Env, planned: readonly string[]) {
  const allowed = new Set(planned);
  for (const ref of removals) {
    expect(allowed.has(ref), ref).toBe(true);
    expect(exists(ref), ref).toBe(true);
  }
  for (const { trackRef } of await db.simRemovals.toArray())
    expect(allowed.has(trackRef)).toBe(true);
}

function exists(trackRef: string): boolean {
  const [, index, n] = /video-(\d{6})\/track-(\d+)$/.exec(trackRef) ?? [];
  return SCENARIOS[pickScenario(Number(index))][Number(n) - 1] !== undefined;
}

/** The kinds the demo defines for the tracks that were removed. */
const kindsRemoved = (removals: readonly string[]) =>
  new Set(removals.map((ref) => kindOf(ref)?.toLowerCase() ?? 'none'));

describe('complete simulation', () => {
  it('removes every identified track of every kind, and accounts for every one, despite faults', async () => {
    const env = await audited({
      size: 400,
      faults: { refused: 0.03, lostBefore: 0.02, lostAfter: 0.02, silent: 0.02 },
    });
    const plan = await planOf(env.services);
    const { jobId } = await simulate(env);
    const { job, checks } = await runToEnd(env, jobId);

    expect(job).toMatchObject({ state: 'completed', total: plan.targets.length });
    expect(checks).toBeGreaterThan(2);
    expect(job.counts.done + job.counts.failed).toBe(job.total);
    expect(job.counts.failed).toBeGreaterThan(0);
    await assertOnlyPlanned(
      env,
      plan.targets.map((target) => target.trackRef),
    );
    // Automatic, uploaded, forced, unrecognised and unidentified tracks are all among them.
    expect([...kindsRemoved(env.removals)].sort()).toEqual([
      'asr',
      'forced',
      'none',
      'standard',
      'translated',
    ]);

    // "Done" means gone from the pretend platform, and "failed" means still there. No exceptions.
    const gone = new Set((await env.db.simRemovals.toArray()).map((r) => r.trackRef));
    for (const item of await env.db.jobItems.where('jobId').equals(jobId).toArray()) {
      expect(gone.has(item.targetRef)).toBe(item.state === 'done');
    }
    // Nothing was ever attempted twice.
    expect(new Set(env.removals).size).toBe(env.removals.length);
    expect(await env.db.locks.count()).toBe(0);
  });

  it('keeps a complete, ordered history of every write', async () => {
    const env = await audited({ size: 150, faults: { refused: 0.05, lostAfter: 0.05 } });
    const { jobId } = await simulate(env);
    const { job } = await runToEnd(env, jobId);
    const history = await env.services.jobs.operations(jobId);
    const events = history.map((o) => o.event);
    expect(events[0]).toBe('job-created');
    expect(events.at(-1)).toBe('job-completed');
    expect(events.filter((e) => e === 'write-started')).toHaveLength(env.removals.length);

    for (const item of await env.db.jobItems.where('jobId').equals(jobId).toArray()) {
      const own = history.filter((o) => o.seq === item.seq).map((o) => o.event);
      expect(own[0]).toBe('write-started');
      const ending = own.slice(1).join(' ');
      expect(['removed-verified', 'failed', 'uncertain reconciled']).toContain(ending);
      if (item.state === 'done') expect(ending).not.toBe('failed');
    }
    expect(history.every((o) => o.source === 'mock')).toBe(true);
    expect(job.batches).toBe((await env.services.jobs.checkpoints(jobId)).length);
  });

  it('shows the result in the next audit: exactly the planned tracks of each kind are gone', async () => {
    const env = await audited({ size: 200 });
    const before = await env.services.inventory.trackCounts(channelId);
    const { byKind, excluded } = await planOf(env.services);
    const { jobId } = await simulate(env);
    await runToEnd(env, jobId);
    await env.send({
      type: 'jobs.create',
      requestId: crypto.randomUUID(),
      channelId,
      scope: 'all',
    });
    await env.services.queue.idle();
    expect(byKind.manual).toBeGreaterThan(0);
    expect(await env.services.inventory.trackCounts(channelId)).toEqual({
      asr: before.asr - byKind.asr,
      manual: before.manual - byKind.manual,
      unknown: before.unknown - byKind.unknown,
    });
    // Only what was left out remains: tracks still processing, here.
    const left = Object.values(excluded).reduce((a, b) => a + b, 0);
    const after = await env.services.inventory.trackCounts(channelId);
    expect(after.asr + after.manual + after.unknown).toBe(left);
    await env.send({ type: 'demo.load', count: 200 });
    expect(await env.db.simRemovals.count()).toBe(0);
    expect(await env.db.operations.count()).toBe(0);
  });
});

describe('planning and approval', () => {
  it('puts every track in exactly one bucket, and targets only identified, settled ones', async () => {
    const env = await audited({ size: 1_000 });
    const { videos, tracks } = await env.services.inventory.planInputs(channelId);
    const plan = buildPlan(videos, tracks, null);
    const excluded = Object.values(plan.excluded).reduce((a, b) => a + b, 0);
    expect(plan.targets.length + excluded).toBe(tracks.length);
    // Kind is no reason to leave a track out.
    expect(plan.byKind.asr).toBeGreaterThan(0);
    expect(plan.byKind.manual).toBeGreaterThan(0);
    expect(plan.byKind.unknown).toBeGreaterThan(0);
    expect(plan.byKind.asr + plan.byKind.manual + plan.byKind.unknown).toBe(plan.targets.length);
    expect(plan.excluded.processing).toBeGreaterThan(0);
    expect(plan.approval?.kinds).toEqual(plan.byKind);
    const byRef = new Map(tracks.map((track) => [track.trackRef, track]));
    for (const target of plan.targets) {
      const track = byRef.get(target.trackRef);
      if (!track) throw new Error('missing');
      expect(isIdentified(track)).toBe(true);
      expect(track.evidence.status?.toLowerCase() ?? 'serving').toBe('serving');
    }
    // Tracks without a language are one group the person can choose.
    expect(plan.byLanguage.some((l) => l.languageTag === 'und')).toBe(true);
  });

  it('limits itself to the chosen languages', async () => {
    const env = await audited({ size: 200 });
    const plan = await planOf(env.services, ['bn']);
    expect(plan.targets.every((t) => t.languageTag === 'bn')).toBe(true);
    const { jobId } = await simulate(env, plan.approval);
    const { job } = await runToEnd(env, jobId);
    expect(job.counts.done).toBe(plan.targets.length);
    expect(env.removals.length).toBe(plan.targets.length);
  });

  it.each([
    ['count', (p: ApprovedPlan) => ({ ...p, tracks: p.tracks - 1 })],
    ['digest', (p: ApprovedPlan) => ({ ...p, digest: '0'.repeat(14) })],
    ['languages', (p: ApprovedPlan) => ({ ...p, languages: ['en'] })],
    ['videos', (p: ApprovedPlan) => ({ ...p, videos: p.videos + 1 })],
    ['kinds', (p: ApprovedPlan) => ({ ...p, kinds: { asr: 0, manual: 0, unknown: p.tracks } })],
    ['missing kinds', ({ kinds: _kinds, ...p }: ApprovedPlan) => p],
  ])('refuses an approval whose %s does not match', async (_name, tamper) => {
    const env = await audited();
    const { approval } = await planOf(env.services);
    await expect(simulate(env, tamper(approval))).rejects.toThrow('INVALID_STATE');
    expect(env.removals).toEqual([]);
  });

  it('refuses an approval given before the audit changed', async () => {
    const env = await audited();
    const { approval, targets } = await planOf(env.services);
    const first = targets[0];
    if (!first) throw new Error('empty');
    // The same tracks, but one is now of another kind: what was approved no longer holds.
    const track = await env.db.tracks.get([first.videoId, first.trackRef]);
    const other = track?.verdict === 'MANUAL' ? 'ASR' : 'MANUAL';
    await env.db.tracks.update([first.videoId, first.trackRef], { verdict: other });
    await expect(simulate(env, approval)).rejects.toThrow('INVALID_STATE');
  });

  it('refuses to run without an approval, or on a real channel', async () => {
    const env = await audited();
    const requestId = crypto.randomUUID();
    const malformed = await env.dispatch({ type: 'simulation.create', requestId, channelId }, true);
    expect(malformed).toMatchObject({ error: { code: 'INVALID_MESSAGE' } });

    const { approval } = await planOf(env.services);
    const live = `UC${'x'.repeat(22)}`;
    await env.services.inventory.putChannel({
      channelId: live,
      title: 'Real',
      source: 'live',
      verification: 'verified',
      updatedAt: new Date().toISOString(),
    });
    await expect(
      env.send({ type: 'simulation.create', requestId, channelId: live, plan: approval }),
    ).rejects.toThrow('WRITE_NOT_AUTHORIZED');
  });

  it('cannot even store a writing job for a real channel', async () => {
    const env = await audited();
    const { jobId } = await simulate(env);
    const { job } = await runToEnd(env, jobId);
    expect(JobSchema.safeParse(job).success).toBe(true);
    expect(JobSchema.safeParse({ ...job, source: 'live' }).success).toBe(false);
    expect(JobSchema.safeParse({ ...job, plan: null }).success).toBe(false);
    expect(JobSchema.safeParse({ ...job, kind: 'audit' }).success).toBe(false);
  });

  it('allows simulations on demo data only, and not during an emergency stop', () => {
    const ok = { kind: 'removal-simulation', source: 'mock', emergencyStop: false };
    expect(simulationAllowed(ok)).toBe(true);
    for (const patch of [{ source: 'live' }, { kind: 'audit' }, { emergencyStop: true }]) {
      expect(simulationAllowed({ ...ok, ...patch })).toBe(false);
    }
  });
});

describe('each guard holds without help from the others', () => {
  it('a video whose latest inspection failed is never planned', async () => {
    const env = await audited();
    const { targets } = await planOf(env.services);
    const first = targets[0];
    if (!first) throw new Error('empty');
    const auditError = {
      code: 'TRANSIENT' as const,
      message: 'x',
      at: new Date().toISOString(),
      attempts: 1,
    };
    await env.db.videos.update([channelId, first.videoId], { auditError });
    const { videos, tracks } = await env.services.inventory.planInputs(channelId);
    const plan = buildPlan(videos, tracks, null);
    expect(plan.targets.some((t) => t.videoId === first.videoId)).toBe(false);
    expect(plan.excluded['audit-failed']).toBeGreaterThan(0);
  });

  it('storage refuses a simulation on a real channel', async () => {
    const env = await audited();
    const { approval } = await planOf(env.services);
    const live = `UC${'x'.repeat(22)}`;
    await env.services.inventory.putChannel({
      channelId: live,
      title: 'Real',
      source: 'live',
      verification: 'verified',
      updatedAt: new Date().toISOString(),
    });
    const create = env.services.jobs.create({
      jobId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      kind: 'removal-simulation',
      effect: 'write',
      channelId: live,
      scope: 'all',
      plan: approval,
    });
    await expect(create).rejects.toMatchObject({ code: 'WRITE_NOT_AUTHORIZED' });
  });

  it('permission to write is tied to the live attempt, the job, the lock and demo data', async () => {
    const env = await audited({ size: 12 });
    env.setHook(() => new Promise(() => undefined));
    const { jobId } = await simulate(env);
    const inFlight = () => env.services.jobs.items(jobId, 'in-flight');
    await until(async () => (await inFlight()).length === 1);
    const [item] = await inFlight();
    if (!item?.attemptId) throw new Error('nothing in flight');
    const { seq, attemptId } = item;
    const ask = (id = attemptId) => env.services.jobs.beginWrite(jobId, seq, id);

    expect(await ask(crypto.randomUUID())).toBe(false);
    const job = await env.services.jobs.require(jobId);
    await env.db.jobs.put({ ...job, source: 'live' });
    expect(await ask()).toBe(false);
    await env.db.jobs.put({ ...job, state: 'paused', pauseReason: 'user' });
    expect(await ask()).toBe(false);
    await env.db.jobs.put(job);
    const locks = await env.db.locks.toArray();
    await env.db.locks.clear();
    expect(await ask()).toBe(false);
    await env.db.locks.bulkPut(locks);
    expect(await ask()).toBe(true);
    // Permission is given once.
    expect(await ask()).toBe(false);
  });
});

describe('checks before each removal', () => {
  const change =
    (edit: (o: CaptionObservation[]) => CaptionObservation[]): ProbeAdapter['hook'] =>
    async (id, next, signal) =>
      edit(await next(id, signal));

  it.each([
    ['ALREADY_ABSENT', () => []],
    // Its kind changed: whatever it is now, it is not what was looked at.
    ['EVIDENCE_CHANGED', (o) => o.map((t) => ({ ...t, trackKind: 'translated' }))],
    ['EVIDENCE_CHANGED', (o) => o.map((t) => ({ ...t, label: `${t.label} v2` }))],
    // The same track reported twice, differently: it cannot be told apart.
    ['NOT_IDENTIFIED', (o) => [...o, ...o.map((t) => ({ ...t, label: `${t.label} x` }))]],
  ] as [string, (o: CaptionObservation[]) => CaptionObservation[]][])(
    'leaves the track alone: %s',
    async (code, edit) => {
      const env = await audited({ size: 12 });
      const plan = await planOf(env.services);
      env.setHook(change(edit));
      const { jobId } = await simulate(env);
      await env.services.queue.idle();
      const job = await env.services.jobs.require(jobId);
      expect(job.counts.skipped).toBe(plan.targets.length);
      const items = await env.services.jobs.items(jobId, 'skipped');
      expect(items.every((i) => i.error?.code === code)).toBe(true);
      expect(env.removals).toEqual([]);
    },
  );

  it.each([
    ['already removed', { simulatedRemovalAt: new Date(0).toISOString() }],
    ['identity in doubt', { reasons: ['duplicate-conflict' as const] }],
    ['inspection failed', { channelId: 'mock:channel-0002' }],
  ])('re-reads the stored record: %s', async (_name, patch) => {
    const env = await audited({ size: 12 });
    const g = gate();
    env.setHook(async (id, next, signal) => {
      await g.opened;
      return next(id, signal);
    });
    const { jobId } = await simulate(env);
    await env.db.tracks.toCollection().modify(patch);
    g.open();
    await env.services.queue.idle();
    const job = await env.services.jobs.require(jobId);
    // The first item may already have read its record; every later one must see the change.
    expect(job.counts.skipped).toBeGreaterThanOrEqual(job.total - 1);
  });

  it('leaves a track alone that started processing after the plan, and says why', async () => {
    const env = await audited({ size: 12 });
    const g = gate();
    env.setHook(async (id, next, signal) => {
      await g.opened;
      return next(id, signal);
    });
    const { jobId } = await simulate(env);
    await env.db.tracks.toCollection().modify((track) => {
      track.evidence = { ...track.evidence, status: 'syncing' };
    });
    g.open();
    await env.services.queue.idle();
    const skipped = await env.services.jobs.items(jobId, 'skipped');
    const job = await env.services.jobs.require(jobId);
    expect(skipped.length).toBeGreaterThanOrEqual(job.total - 1);
    expect(skipped.every((item) => item.error?.code === 'STILL_PROCESSING')).toBe(true);
  });

  it('the pretend platform removes any track it has, and refuses anything else', async () => {
    const state = new MemorySimState();
    const remover = new MockRemover(state);
    let removed = 0;
    for (let i = 0; i < 300; i += 1) {
      const id = `mock:video-${String(i).padStart(6, '0')}`;
      const tracks = SCENARIOS[pickScenario(i)];
      for (let n = 1; n <= tracks.length; n += 1) {
        await remover.removeTrack(id, `${id}/track-${n}`);
        removed += 1;
      }
      await expect(remover.removeTrack(id, `${id}/track-${tracks.length + 1}`)).rejects.toThrow(
        'refusal',
      );
    }
    expect(removed).toBeGreaterThan(300);
    await expect(remover.removeTrack('abcdefghijk', 'abcdefghijk/track-1')).rejects.toThrow();
    await expect(
      remover.removeTrack('mock:video-000000', 'mock:video-000001/track-1'),
    ).rejects.toThrow();
  });
});

describe('checks after each removal', () => {
  it('a removal that changed nothing is uncertain, then found not applied, and never repeated', async () => {
    const env = await audited({ size: 12, faults: { silent: 1 } });
    const { jobId } = await simulate(env);
    await env.services.queue.idle();
    expect(await env.services.jobs.require(jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'needs-reconciliation',
      counts: { uncertain: 1, done: 0 },
    });
    expect((await env.services.jobs.items(jobId, 'uncertain'))[0]?.error?.code).toBe(
      'STILL_PRESENT',
    );
    const job = JobSchema.parse(await env.send({ type: 'jobs.reconcile', jobId }));
    expect(job.counts).toMatchObject({ uncertain: 0, failed: 1, done: 0 });
    await expect(env.send({ type: 'jobs.retryFailed', jobId })).rejects.toThrow('INVALID_STATE');
    expect(env.removals).toHaveLength(1);
  });

  it('stops hard if any other track changed, and cannot be talked out of it', async () => {
    const env = await audited({ size: 60 });
    env.setHook(async (id, next, signal) => {
      const tracks = await next(id, signal);
      // After a removal, every other track of the video vanishes as well.
      return env.removals.some((ref) => ref.startsWith(id))
        ? tracks.filter((t) => env.removals.includes(t.trackRef))
        : tracks;
    });
    const { jobId } = await simulate(env);
    await env.services.queue.idle();
    const job = await env.services.jobs.require(jobId);
    expect(job).toMatchObject({ pauseReason: 'verification-failed', counts: { uncertain: 1 } });
    const [item] = await env.services.jobs.items(jobId, 'uncertain');
    expect(item?.error?.code).toBe('COLLATERAL_CHANGE');

    await env.send({ type: 'jobs.reconcile', jobId });
    expect((await env.services.jobs.require(jobId)).counts.uncertain).toBe(1);
    await expect(env.send({ type: 'jobs.resume', jobId })).rejects.toThrow('INVALID_STATE');

    // A person can close it, but only as unresolved.
    await env.send({ type: 'jobs.cancel', jobId });
    expect(await env.db.locks.count()).toBe(1);
    const closed = JobSchema.parse(await env.send({ type: 'jobs.acknowledge', jobId }));
    expect(closed.counts).toMatchObject({ uncertain: 0, failed: 1 });
    expect(await env.db.locks.count()).toBe(0);
    const history = await env.services.jobs.operations(jobId);
    expect(history.map((o) => o.event)).toContain('acknowledged');
  });

  it('is uncertain when the result cannot be read back', async () => {
    const env = await audited({ size: 12 });
    env.setHook((id, next, signal) => {
      if (env.removals.length > 0) return Promise.reject(new Error('offline'));
      return next(id, signal);
    });
    const { jobId } = await simulate(env);
    await env.services.queue.idle();
    expect((await env.services.jobs.items(jobId, 'uncertain'))[0]?.error?.code).toBe(
      'VERIFY_FAILED',
    );
    expect((await env.services.jobs.require(jobId)).counts.done).toBe(0);
  });

  it('never counts a write as done without proof', async () => {
    const env = await audited({ size: 12 });
    const { jobId } = await simulate(env);
    await env.send({ type: 'jobs.pause', jobId });
    await env.services.queue.idle();
    const [item] = await env.services.jobs.items(jobId, 'pending');
    if (!item) throw new Error('nothing pending');
    const attemptId = crypto.randomUUID();
    await env.db.jobItems.put({ ...item, state: 'in-flight', attemptId });
    const result = { type: 'done', audit: null, proof: null } as const;
    const job = await env.services.jobs.commit(jobId, [{ seq: item.seq, attemptId, result }], 0);
    expect(job.counts.uncertain).toBe(1);
  });
});

describe('control and recovery', () => {
  it('pauses, resumes and completes', async () => {
    const env = await audited({ size: 60 });
    const { jobId } = await simulate(env);
    await until(async () => (await env.services.jobs.require(jobId)).counts.done >= 3);
    await env.send({ type: 'jobs.pause', jobId });
    await env.services.queue.idle();
    const paused = await env.services.jobs.require(jobId);
    expect(paused.counts).toMatchObject({ uncertain: 0, 'in-flight': 0 });
    await env.send({ type: 'jobs.resume', jobId });
    const { job } = await runToEnd(env, jobId);
    expect(job.counts.done).toBe(job.total);
    expect(new Set(env.removals).size).toBe(job.total);
  });

  it('cancels, keeping what was verified', async () => {
    const env = await audited({ size: 60 });
    const { jobId } = await simulate(env);
    await until(async () => (await env.services.jobs.require(jobId)).counts.done >= 3);
    await env.send({ type: 'jobs.cancel', jobId });
    const job = await env.services.jobs.require(jobId);
    expect(job.state).toBe('cancelled');
    // Whatever cancel interrupted is either verified, untouched, or honestly uncertain.
    const { done, cancelled, uncertain } = job.counts;
    expect(done + cancelled + uncertain).toBe(job.total);
    expect(await env.db.simRemovals.count()).toBeLessThanOrEqual(done + uncertain);
  });

  it('emergency stop during the checks writes nothing and leaves nothing uncertain', async () => {
    const env = await audited({ size: 12 });
    let waiting = false;
    env.setHook(() => {
      waiting = true;
      return new Promise(() => undefined);
    });
    const { jobId } = await simulate(env);
    await until(() => waiting);
    await env.send({ type: 'safety.engageStop' });
    await env.services.queue.idle();
    const job = await env.services.jobs.require(jobId);
    expect(job).toMatchObject({ pauseReason: 'emergency-stop', counts: { uncertain: 0 } });
    expect(job.counts.pending).toBe(job.total);
    expect(env.removals).toEqual([]);
  });

  it('emergency stop set during the checks blocks the write in storage', async () => {
    const env = await audited({ size: 12 });
    env.setHook(async (id, next, signal) => {
      await env.services.settings.update({ emergencyStop: true }); // The engine is never told.
      return next(id, signal);
    });
    const { jobId } = await simulate(env);
    await env.services.queue.idle();
    expect(env.removals).toEqual([]);
    expect((await env.services.jobs.require(jobId)).counts.uncertain).toBe(0);
  });

  it('a crash during the checks costs nothing', async () => {
    const env = await audited({ size: 12 });
    let waiting = false;
    env.setHook(() => {
      waiting = true;
      return new Promise(() => undefined);
    });
    const { jobId } = await simulate(env);
    await until(() => waiting);
    const restarted = open({ db: env.db });
    await restarted.services.queue.ready();
    const job = await restarted.services.jobs.require(jobId);
    expect(job).toMatchObject({ state: 'paused', pauseReason: 'interrupted' });
    expect(job.counts).toMatchObject({ uncertain: 0, pending: job.total });
  });

  it.each([
    ['before', false],
    ['after', true],
  ])(
    'a crash %s the removal took effect is uncertain, then settled by looking',
    async (_n, applied) => {
      const env = await audited({ size: 12 });
      const plan = await planOf(env.services);
      const { jobId } = await simulate(env);
      await env.send({ type: 'jobs.pause', jobId });
      await env.services.queue.idle();
      // Recreate the exact stored state of a worker that died after the write began.
      const [item] = await env.services.jobs.items(jobId, 'pending');
      if (!item) throw new Error('nothing pending');
      await env.db.jobItems.put({
        ...item,
        state: 'in-flight',
        attemptId: crypto.randomUUID(),
        writeStartedAt: new Date().toISOString(),
      });
      if (applied) {
        const at = new Date().toISOString();
        await env.db.simRemovals.put({ videoId: item.videoId, trackRef: item.targetRef, at });
      }
      const doneBefore = (await env.services.jobs.require(jobId)).counts.done;

      const restarted = open({ db: env.db });
      await restarted.services.queue.ready();
      expect(await restarted.services.jobs.require(jobId)).toMatchObject({
        pauseReason: 'needs-reconciliation',
        counts: { uncertain: 1 },
      });
      await expect(restarted.send({ type: 'jobs.resume', jobId })).rejects.toThrow('INVALID_STATE');
      await restarted.send({ type: 'jobs.reconcile', jobId });
      const settled = await restarted.services.jobs.require(jobId);
      expect(settled.counts).toMatchObject(
        applied ? { done: doneBefore + 1, failed: 0 } : { done: doneBefore, failed: 1 },
      );
      await restarted.send({ type: 'jobs.resume', jobId });
      const { job } = await runToEnd(restarted, jobId);
      expect(job.counts.done).toBe(plan.targets.length - (applied ? 0 : 1));
      expect(restarted.removals).not.toContain(item.targetRef);
    },
  );

  it('a check that answers too late cannot start a write', async () => {
    const env = await audited({ size: 12 });
    const g = gate();
    let held = false;
    env.setHook(async (id, next, signal) => {
      const tracks = await next(id, signal);
      held = true;
      await g.opened;
      return tracks;
    });
    const { jobId } = await simulate(env);
    await until(() => held);
    await env.send({ type: 'jobs.cancel', jobId });
    g.open();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(env.removals).toEqual([]);
    expect((await env.services.jobs.require(jobId)).counts.uncertain).toBe(0);
  });

  it('repeating a request starts nothing new', async () => {
    const env = await audited({ size: 12 });
    const { approval } = await planOf(env.services);
    const command: Command = {
      type: 'simulation.create',
      requestId: crypto.randomUUID(),
      channelId,
      plan: approval,
    };
    const first = JobSchema.parse(await env.send(command));
    await env.services.queue.idle();
    const second = JobSchema.parse(await env.send(command));
    expect(second.jobId).toBe(first.jobId);
    expect(env.removals).toHaveLength(approval.tracks);
  });

  it('does not offer the same tracks twice', async () => {
    const env = await audited({ size: 40 });
    const { jobId } = await simulate(env);
    await runToEnd(env, jobId);
    await expect(planOf(env.services)).rejects.toThrow('Nothing to simulate');
  });

  it('pauses if the demo channel is swapped', async () => {
    const env = await audited({ size: 30 });
    const channel = await new ProbeAdapter(1).getChannel();
    vi.spyOn(ProbeAdapter.prototype, 'getChannel').mockResolvedValue({
      ...channel,
      channelId: 'mock:channel-0002',
    });
    const { jobId } = await simulate(env);
    await env.services.queue.idle();
    expect((await env.services.jobs.require(jobId)).pauseReason).toBe('channel-unconfirmed');
    expect(env.removals).toEqual([]);
  });
});
