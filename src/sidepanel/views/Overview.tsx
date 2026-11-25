import { useLiveQuery } from 'dexie-react-hooks';
import { CircleCheck, CircleMinus, RefreshCw } from 'lucide-react';
import type { Channel } from '@/core/domain/models';
import { isTerminal } from '@/core/queue/models';
import { AuditBreakdown } from '@/sidepanel/components/AuditBreakdown';
import { LoadDemoButton } from '@/sidepanel/components/DemoButton';
import { JobCard } from '@/sidepanel/components/JobCard';
import { StartAudit } from '@/sidepanel/components/StartAudit';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { useAppStore, type StudioState } from '@/sidepanel/store/app-store';

export function Overview() {
  const channels = useLiveQuery(() => reads.inventory.channels());
  const channel = channels?.[0];

  return (
    <div className="flex flex-col gap-3 p-3.5">
      {channel ? <ChannelOverview channel={channel} /> : channels && <NoChannel />}
      <StudioCard />
      <SafetyCard />
    </div>
  );
}

function NoChannel() {
  return (
    <Card title="No channel loaded">
      <div className="flex flex-col items-start gap-3">
        <p className="text-ink-mute">
          Reading a live channel is not available yet. Explore with an offline demo channel of 2,500
          videos instead.
        </p>
        <LoadDemoButton />
      </div>
    </Card>
  );
}

function ChannelOverview({ channel }: { channel: Channel }) {
  const { channelId } = channel;
  const summary = useLiveQuery(() => reads.inventory.auditSummary(channelId), [channelId]);
  const jobs = useLiveQuery(() => reads.jobs.list());
  const active = jobs?.find((job) => !isTerminal(job.state));

  return (
    <>
      <Card
        title={channel.title}
        action={channel.source === 'mock' ? <Badge tone="warn">Demo</Badge> : undefined}
      >
        {summary && jobs && (
          <div className="flex flex-col gap-4">
            <AuditBreakdown summary={summary} />
            {!active && <StartAudit channelId={channelId} summary={summary} />}
          </div>
        )}
      </Card>
      {active && <JobCard key={active.jobId} job={active} />}
    </>
  );
}

function StudioCard() {
  const studio = useAppStore((s) => s.studio);
  const refresh = useAppStore((s) => s.refreshStudio);
  const setView = useAppStore((s) => s.setView);

  return (
    <Card
      title="YouTube Studio"
      action={
        <button
          type="button"
          aria-label="Check YouTube Studio connection"
          onClick={() => void refresh()}
          className="rounded-md p-1.5 text-ink-mute transition-colors hover:bg-navy-700 hover:text-ink"
        >
          <RefreshCw aria-hidden size={14} />
        </button>
      }
    >
      <StudioDetail studio={studio} />
      <Button className="mt-3" onClick={() => setView('diagnostics')}>
        Open diagnostics
      </Button>
    </Card>
  );
}

function StudioDetail({ studio }: { studio: StudioState }) {
  if (studio.kind === 'checking') return <p className="text-ink-mute">Checking…</p>;
  if (studio.kind === 'unavailable') return <p className="text-ink-mute">{studio.reason}</p>;

  const { channelId, videoId, section } = studio.context;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        <Badge tone="ok">Page detected</Badge>
        <Badge tone="warn">Identity unverified</Badge>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {channelId && <Fact label="Channel ID" value={channelId} />}
        {videoId && <Fact label="Video ID" value={videoId} />}
        {section && <Fact label="Section" value={section} />}
      </dl>
      <p className="text-xs text-ink-mute">
        Read from the page address only. This does not prove which account is signed in.
      </p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-ink-mute">{label}</dt>
      <dd className="font-mono break-all text-ink-soft">{value}</dd>
    </>
  );
}

function SafetyCard() {
  const safety = useAppStore((s) => s.status?.safety);

  return (
    <Card
      title="Removal safety checks"
      action={
        safety && !safety.removalAllowed ? <Badge tone="violet">Removal locked</Badge> : undefined
      }
    >
      {safety ? (
        <ul className="flex flex-col gap-2.5">
          {safety.gates.map((gate) => (
            <li key={gate.id} className="flex gap-2.5">
              {gate.passed ? (
                <CircleCheck aria-label="Passed" size={16} className="mt-px shrink-0 text-ok" />
              ) : (
                <CircleMinus
                  aria-label="Blocked"
                  size={16}
                  className="mt-px shrink-0 text-ink-mute"
                />
              )}
              <div className="min-w-0">
                <p className="font-medium">{gate.label}</p>
                <p className="text-xs text-ink-mute">{gate.reason}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-mute">Loading…</p>
      )}
    </Card>
  );
}
