import { useLiveQuery } from 'dexie-react-hooks';
import { Trash2 } from 'lucide-react';
import { isTerminal, type Job } from '@/core/queue/models';
import { FailureSummary } from '@/sidepanel/components/FailureSummary';
import { SimulationCard } from '@/sidepanel/components/SimulationCard';
import { JobCard } from '@/sidepanel/components/JobCard';
import { LoadDemoButton } from '@/sidepanel/components/DemoButton';
import { StartAudit } from '@/sidepanel/components/StartAudit';
import { Badge, Card, EmptyState } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { formatCount, formatTime } from '@/sidepanel/format';
import { jobStatus, jobTitle } from '@/sidepanel/labels';
import { useAppStore } from '@/sidepanel/store/app-store';

export function Jobs() {
  const jobs = useLiveQuery(() => reads.jobs.list());
  const channels = useLiveQuery(() => reads.inventory.channels());
  const channel = channels?.[0];
  const channelId = channel?.channelId;
  const summary = useLiveQuery(
    () => (channelId ? reads.inventory.auditSummary(channelId) : undefined),
    [channelId],
  );

  if (!jobs || !channels) return <p className="p-3.5 text-ink-mute">Loading…</p>;
  if (!channel || !channelId) {
    return (
      <EmptyState
        title="No channel to audit"
        text="Load the offline demo channel to try an audit."
        action={<LoadDemoButton />}
      />
    );
  }

  const [latest, ...older] = jobs;
  const idle = jobs.every((job) => isTerminal(job.state));
  return (
    <div className="flex flex-col gap-3 p-3.5">
      {latest && <JobCard key={latest.jobId} job={latest} />}
      {idle && summary && (
        <Card title="Start an audit">
          <p className="mb-3 text-ink-mute">
            An audit reads and classifies subtitles. It changes nothing.
          </p>
          <StartAudit channelId={channelId} summary={summary} />
        </Card>
      )}
      {idle && <FailureSummary channelId={channelId} demo={channel.source === 'mock'} />}
      {idle && channel.source === 'mock' && <SimulationCard channelId={channelId} />}
      {older.length > 0 && (
        <Card title="Earlier jobs">
          <ul className="divide-y divide-navy-700/60">
            {older.map((job) => (
              <HistoryRow key={job.jobId} job={job} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function HistoryRow({ job }: { job: Job }) {
  const run = useAppStore((s) => s.run);
  const status = jobStatus(job);

  return (
    <li className="flex items-center gap-2 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium">{jobTitle(job)}</p>
        <p className="text-[11px] text-ink-mute tabular-nums">
          {formatTime(job.createdAt)}, {formatCount(job.counts.done)} of {formatCount(job.total)}
        </p>
      </div>
      <Badge tone={status.tone}>{status.text}</Badge>
      {isTerminal(job.state) && job.counts.uncertain === 0 && (
        <button
          type="button"
          aria-label={`Remove job from ${formatTime(job.createdAt)} from history`}
          onClick={() =>
            void run({ type: 'jobs.forget', jobId: job.jobId }, 'Job removed from history.')
          }
          className="rounded-md p-1.5 text-ink-mute transition-colors hover:bg-navy-700 hover:text-ink"
        >
          <Trash2 aria-hidden size={14} />
        </button>
      )}
    </li>
  );
}
