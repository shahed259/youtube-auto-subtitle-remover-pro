import { useLiveQuery } from 'dexie-react-hooks';
import type { LogLevel } from '@/core/domain/models';
import { Badge, Button, EmptyState, type Tone } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { formatTime } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';

const LEVEL_TONE: Record<LogLevel, Tone> = {
  debug: 'neutral',
  info: 'violet',
  warn: 'warn',
  error: 'danger',
};
const SHOWN = 200;

export function ActivityLog() {
  const entries = useLiveQuery(() => reads.logs.recent(SHOWN));
  const run = useAppStore((s) => s.run);

  if (!entries) return <p className="p-3.5 text-ink-mute">Loading…</p>;
  if (entries.length === 0) {
    return <EmptyState title="No activity" text="Operations are recorded here, on this device." />;
  }

  return (
    <div className="p-3.5">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[13px] font-semibold">Latest activity</h2>
        <Button onClick={() => void run({ type: 'logs.clear' }, 'Activity cleared.')}>Clear</Button>
      </div>
      <ol className="divide-y divide-navy-800">
        {entries.map((entry) => (
          <li key={entry.id} className="py-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate font-mono text-xs">{entry.event}</p>
              <Badge tone={LEVEL_TONE[entry.level]}>{entry.level}</Badge>
            </div>
            <time dateTime={entry.at} className="text-[11px] text-ink-mute tabular-nums">
              {formatTime(entry.at)}
            </time>
            {Object.keys(entry.detail).length > 0 && (
              <p className="mt-1 font-mono text-[11px] break-words text-ink-soft">
                {JSON.stringify(entry.detail)}
              </p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
