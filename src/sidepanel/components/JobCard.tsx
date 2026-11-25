import { Pause, Play, RotateCcw, SearchCheck, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { guidanceFor } from '@/core/queue/guidance';
import { isTerminal, type Job, type JobItem, type JobKind } from '@/core/queue/models';
import { progressOf } from '@/core/queue/policy';
import { reads } from '@/sidepanel/data';
import {
  formatCount,
  formatEta,
  formatPercent,
  formatTime,
  languageName,
  plural,
} from '@/sidepanel/format';
import { countLabels, jobStatus, jobTitle, PAUSE_TEXT, SCOPE_LABEL } from '@/sidepanel/labels';
import { useAppStore } from '@/sidepanel/store/app-store';
import { Badge, Button, Card } from './ui';

const ITEMS_SHOWN = 20;

export function JobCard({ job }: { job: Job }) {
  const progress = progressOf(job);
  const status = jobStatus(job);
  const unit = job.kind === 'audit' ? 'video' : 'track';

  return (
    <Card title={jobTitle(job)} action={<Badge tone={status.tone}>{status.text}</Badge>}>
      <div className="flex flex-col gap-3">
        <div>
          <div className="mb-1.5 flex items-baseline justify-between gap-2 tabular-nums">
            <p>
              <span className="text-lg font-semibold">{formatCount(progress.settled)}</span>
              <span className="text-ink-mute">
                {' '}
                of {plural(job.total, unit)} {job.state === 'cancelled' ? 'settled' : 'processed'}
              </span>
            </p>
            <p className="text-ink-soft">{formatPercent(progress.fraction)}</p>
          </div>
          <div
            role="progressbar"
            aria-label={job.kind === 'audit' ? 'Audit progress' : 'Simulation progress'}
            aria-valuemin={0}
            aria-valuemax={job.total}
            aria-valuenow={progress.settled}
            className="h-2 overflow-hidden rounded-full bg-violet-500/20"
          >
            <div
              className="h-full rounded-full bg-violet-500 transition-[width] duration-300"
              style={{ width: `${progress.fraction * 100}%` }}
            />
          </div>
          {progress.etaMs !== null && (
            <p className="mt-1.5 text-xs text-ink-mute tabular-nums">
              {formatCount(progress.perMinute ?? 0)} per minute, {formatEta(progress.etaMs)}
            </p>
          )}
        </div>

        {job.pauseReason && <p className="text-xs text-warn">{PAUSE_TEXT[job.pauseReason]}</p>}
        <JobCounts job={job} />
        {job.kind === 'audit' && job.counts.done > 0 && (
          <p className="text-xs text-ink-mute tabular-nums">
            Tracks found: {formatCount(job.tally.asr)} automatic, {formatCount(job.tally.manual)}{' '}
            manual, {formatCount(job.tally.unknown)} unknown.
          </p>
        )}
        {job.plan && (
          <p className="text-xs text-ink-mute">
            Approved: {plural(job.plan.tracks, 'automatic track')} in{' '}
            {plural(job.plan.videos, 'demo video')},{' '}
            {job.plan.languages.map(languageName).join(', ')}. Nothing on YouTube is changed.
          </p>
        )}
        {job.kind === 'audit' && (
          <p className="text-[11px] text-ink-mute">{SCOPE_LABEL[job.scope]}.</p>
        )}
        {job.kind === 'removal-simulation' && <AttentionItems job={job} />}
        <JobActions job={job} />
        {job.finishedAt && (
          <p className="text-[11px] text-ink-mute">Ended {formatTime(job.finishedAt)}</p>
        )}
      </div>
    </Card>
  );
}

function JobCounts({ job: { counts, kind } }: { job: Job }) {
  const names = countLabels(kind);
  const facts = [
    [names.done, counts.done],
    ['Waiting', counts.pending + counts['in-flight']],
    ['Retrying', counts['retry-wait']],
    [names.skipped, counts.skipped],
    [names.failed, counts.failed],
    ['Uncertain', counts.uncertain],
    ['Cancelled', counts.cancelled],
  ] as const;
  const shown = facts.filter(([label, n]) => n > 0 || label === names.done);

  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {shown.map(([label, n]) => (
        <div key={label} className="flex gap-1.5">
          <dt className="text-ink-mute">{label}</dt>
          <dd className="font-semibold tabular-nums">{formatCount(n)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Tracks a simulation did not remove, and why. */
function AttentionItems({ job: { jobId, kind, counts } }: { job: Job }) {
  const items = useLiveQuery(
    async () =>
      (
        await Promise.all(
          (['uncertain', 'failed', 'skipped'] as const).map((state) =>
            reads.jobs.items(jobId, state, ITEMS_SHOWN),
          ),
        )
      ).flat(),
    [jobId, counts.uncertain, counts.failed, counts.skipped],
  );
  if (!items || items.length === 0) return null;
  const total = counts.uncertain + counts.failed + counts.skipped;

  return (
    <details open={counts.uncertain > 0}>
      <summary className="cursor-pointer text-xs font-medium text-violet-300">
        {plural(total, 'track')} not removed, and why
      </summary>
      <ul className="mt-2 flex flex-col gap-2">
        {items.slice(0, ITEMS_SHOWN).map((item) => (
          <li key={item.seq}>
            <p className="font-mono text-[11px] break-all text-ink-soft">{item.targetRef}</p>
            <Explanation kind={kind} item={item} />
          </li>
        ))}
      </ul>
      {total > ITEMS_SHOWN && (
        <p className="mt-2 text-xs text-ink-mute">The full list is in the simulation report.</p>
      )}
    </details>
  );
}

function Explanation({ kind, item }: { kind: JobKind; item: JobItem }) {
  const guidance = guidanceFor(kind, item);
  if (!guidance) return null;
  return (
    <p className="text-[11px] text-ink-mute">
      <span className="font-medium text-ink-soft">{guidance.title}.</span> {guidance.action}{' '}
      {item.error && `Recorded: ${item.error.message}`}
    </p>
  );
}

function JobActions({ job }: { job: Job }) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const stopped = useAppStore((s) => s.status?.settings.emergencyStop ?? true);
  const [confirming, setConfirming] = useState(false);
  const { jobId, counts } = job;
  const busy = pending !== null;

  if (confirming && !isTerminal(job.state)) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="w-full text-xs text-ink-soft">
          Cancel this job? Results so far are kept, but it cannot be continued.
        </p>
        <Button onClick={() => setConfirming(false)}>Keep job</Button>
        <Button
          tone="danger"
          disabled={busy}
          onClick={() => void run({ type: 'jobs.cancel', jobId }, 'Job cancelled.')}
        >
          Cancel job
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2 empty:hidden">
      {job.state === 'running' && (
        <Button
          disabled={busy}
          onClick={() => void run({ type: 'jobs.pause', jobId }, 'Job paused.')}
        >
          <Pause aria-hidden size={13} /> Pause
        </Button>
      )}
      {job.state === 'paused' && counts.uncertain === 0 && (
        <Button
          tone="primary"
          disabled={busy || stopped}
          onClick={() => void run({ type: 'jobs.resume', jobId }, 'Job resumed.')}
        >
          <Play aria-hidden size={13} /> Resume
        </Button>
      )}
      {(job.state === 'paused' || counts.uncertain > 0) && (
        <Button
          disabled={busy}
          onClick={() => void run({ type: 'jobs.reconcile', jobId }, 'Saved results checked.')}
        >
          <SearchCheck aria-hidden size={13} /> Check results
        </Button>
      )}
      {counts.uncertain > 0 && job.state !== 'running' && (
        <AcceptUnresolved jobId={jobId} count={counts.uncertain} />
      )}
      {job.effect === 'read' &&
        counts.failed > 0 &&
        (job.state === 'completed' || job.state === 'paused') && (
          <Button
            disabled={busy || stopped}
            onClick={() => void run({ type: 'jobs.retryFailed', jobId }, 'Retrying failed videos.')}
          >
            <RotateCcw aria-hidden size={13} /> Retry {plural(counts.failed, 'failure')}
          </Button>
        )}
      {!isTerminal(job.state) && (
        <Button tone="danger" onClick={() => setConfirming(true)}>
          <X aria-hidden size={13} /> Cancel
        </Button>
      )}
    </div>
  );
}

/** Two deliberate clicks: this gives up on finding out what happened. */
function AcceptUnresolved({ jobId, count }: { jobId: string; count: number }) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const [confirming, setConfirming] = useState(false);

  return confirming ? (
    <Button
      tone="danger"
      disabled={pending !== null}
      onClick={() => void run({ type: 'jobs.acknowledge', jobId }, 'Accepted as unresolved.')}
    >
      Confirm: {plural(count, 'outcome')} unknown
    </Button>
  ) : (
    <Button onClick={() => setConfirming(true)}>Accept as unresolved</Button>
  );
}
