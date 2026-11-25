import { useLiveQuery } from 'dexie-react-hooks';
import { CircleCheck, CircleMinus } from 'lucide-react';
import type { Channel } from '@/core/domain/models';
import { isTerminal } from '@/core/queue/models';
import { AuditBreakdown } from '@/sidepanel/components/AuditBreakdown';
import { LoadDemoButton } from '@/sidepanel/components/DemoButton';
import { JobCard } from '@/sidepanel/components/JobCard';
import { StartAudit } from '@/sidepanel/components/StartAudit';
import { StudioCard } from '@/sidepanel/components/StudioCard';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { formatCount, plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';

export function Overview() {
  const channels = useLiveQuery(() => reads.inventory.channels());
  const channel = channels?.[0];

  return (
    <div className="flex flex-col gap-3 p-3.5">
      {channel ? <ChannelOverview channel={channel} /> : channels && <NoChannel />}
      <WorkListCard />
      <StudioCard />
      <SafetyCard />
    </div>
  );
}

function WorkListCard() {
  const items = useLiveQuery(() => reads.worklist.list().catch(() => []));
  const setView = useAppStore((s) => s.setView);
  const left = items?.filter((item) => item.review === null).length ?? 0;
  return (
    <Card title="Work list: real videos, checked by you">
      <p className="mb-3 text-ink-mute">
        {items && items.length > 0
          ? `${plural(items.length - left, 'video')} checked, ${formatCount(left)} to go. Nothing is removed.`
          : 'Bring your own list of videos, open each one in Studio and note what you see. The page is not read.'}
      </p>
      <Button onClick={() => setView('worklist')}>Open work list</Button>
    </Card>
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
