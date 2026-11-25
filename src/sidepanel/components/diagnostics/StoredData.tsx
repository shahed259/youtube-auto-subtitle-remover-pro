import { useState } from 'react';
import type { IntegrityReport } from '@/data/maintenance';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { formatCount, plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';

export function StoredData() {
  const [report, setReport] = useState<IntegrityReport | 'checking' | 'failed' | null>(null);
  const check = async () => {
    setReport('checking');
    setReport(await reads.maintenance.check().catch(() => 'failed' as const));
  };

  return (
    <>
      <Card title="Check saved data">
        <p className="mb-3 text-ink-mute">
          Reads every record and checks that they agree. Changes nothing.
        </p>
        <Button disabled={report === 'checking'} onClick={() => void check()}>
          {report === 'checking' ? 'Checking…' : 'Check now'}
        </Button>
        <div aria-live="polite">
          {report === 'failed' && (
            <p className="mt-3 text-danger">
              Saved data could not be opened. Close other panels, then try again.
            </p>
          )}
          {report !== null && typeof report === 'object' && <Result report={report} />}
        </div>
      </Card>
      <EraseCard />
    </>
  );
}

function Result({ report }: { report: IntegrityReport }) {
  const unreadable = Object.entries(report.unreadable);
  return (
    <div className="mt-3 flex flex-col items-start gap-2">
      <Badge tone={report.ok ? 'ok' : 'danger'}>
        {report.ok ? 'No problems found' : 'Problems found'}
      </Badge>
      <p className="text-xs text-ink-mute">{formatCount(report.checked)} records checked.</p>
      {!report.ok && (
        <>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-xs">
            {unreadable.map(([table, n]) => (
              <li key={table}>
                {plural(n, 'unreadable record')} in {table}
              </li>
            ))}
            {report.conflicts.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          <p className="text-xs text-ink-mute">
            Export what you need from Reports, then erase local data and load the channel again.
          </p>
        </>
      )}
    </div>
  );
}

/** Two deliberate clicks, like releasing the emergency stop. */
function EraseCard() {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const [confirming, setConfirming] = useState(false);

  return (
    <Card title="Erase local data">
      <p className="mb-3 text-ink-mute">
        Deletes the demo channel, results, job history and activity from this device. Settings and
        the emergency stop stay. Nothing on YouTube changes.
      </p>
      {confirming ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setConfirming(false)}>Keep data</Button>
          <Button
            tone="danger"
            disabled={pending !== null}
            onClick={() => {
              setConfirming(false);
              void run({ type: 'data.erase' }, 'Local data erased.');
            }}
          >
            Confirm erase
          </Button>
        </div>
      ) : (
        <Button tone="danger" onClick={() => setConfirming(true)}>
          Erase local data
        </Button>
      )}
    </Card>
  );
}
