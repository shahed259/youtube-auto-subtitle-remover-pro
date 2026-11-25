import type { JobScope } from '@/core/queue/models';
import type { AuditSummary } from '@/data/repositories';
import { plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';
import { Button } from './ui';

export function useStartAudit(channelId: string) {
  const run = useAppStore((s) => s.run);
  const setView = useAppStore((s) => s.setView);
  const pending = useAppStore((s) => s.pending);
  const stopped = useAppStore((s) => s.status?.settings.emergencyStop ?? true);

  const start = async (scope: JobScope) => {
    const ok = await run(
      { type: 'jobs.create', requestId: crypto.randomUUID(), channelId, scope },
      'Audit started.',
    );
    if (ok) setView('jobs');
  };
  return { start, disabled: pending !== null || stopped };
}

/** Offers the most useful next audit first. */
export function StartAudit({ channelId, summary }: { channelId: string; summary: AuditSummary }) {
  const { start, disabled } = useStartAudit(channelId);
  const { pending, failedUninspected, videos } = summary;
  const remaining = pending + failedUninspected;
  const total = Object.values(videos).reduce((a, b) => a + b, 0);

  return (
    <div className="flex flex-wrap gap-2">
      {pending > 0 && (
        <Button tone="primary" disabled={disabled} onClick={() => void start('not-inspected')}>
          Audit {plural(remaining, 'video')}
        </Button>
      )}
      {remaining < total && (
        <Button disabled={disabled} onClick={() => void start('all')}>
          Audit all again
        </Button>
      )}
    </div>
  );
}
