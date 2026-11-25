import { useLiveQuery } from 'dexie-react-hooks';
import { isTerminal } from '@/core/queue/models';
import { LogLevelSchema } from '@/core/domain/models';
import { FEATURES } from '@/core/flags';
import { LoadDemoButton } from '@/sidepanel/components/DemoButton';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { useAppStore } from '@/sidepanel/store/app-store';

export function SettingsPanel() {
  const status = useAppStore((s) => s.status);
  const run = useAppStore((s) => s.run);
  const setView = useAppStore((s) => s.setView);
  const pending = useAppStore((s) => s.pending);
  const channels = useLiveQuery(() => reads.inventory.channels());
  const jobs = useLiveQuery(() => reads.jobs.list());
  const jobOpen = jobs?.some((job) => !isTerminal(job.state)) ?? true;
  const hasDemo = channels?.some((c) => c.source === 'mock') ?? false;

  if (!status) return <p className="p-3.5 text-ink-mute">Loading…</p>;

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <Card title="Operating mode" action={<Badge tone="violet">Audit</Badge>}>
        <p className="text-ink-mute">
          Nothing here can change YouTube, and the mode cannot be changed. Removal exists only as a
          simulation on demo data.
        </p>
      </Card>
      <Card title="Demo data">
        <p className="mb-3 text-ink-mute">
          An offline channel of 2,500 invented videos, kept separate from any real channel.
        </p>
        <div className="flex flex-wrap gap-2">
          <LoadDemoButton disabled={jobOpen} />
          <Button
            disabled={!hasDemo || jobOpen || pending !== null}
            onClick={() => void run({ type: 'demo.clear' }, 'Demo data removed.')}
          >
            Remove demo data
          </Button>
        </div>
        <p className="mt-2 text-xs text-ink-mute">
          {jobOpen
            ? 'Finish or cancel the current job to change demo data.'
            : 'Loading again also clears earlier results and job history.'}
        </p>
      </Card>
      <Card title="Real channel access">
        <ul className="flex flex-col gap-2.5">
          <Integration
            name="YouTube Studio reading"
            enabled={FEATURES.liveStudioRead}
            needs="Needs page evidence and authorization."
          />
          <Integration
            name="Official YouTube API"
            enabled={FEATURES.youtubeApi}
            needs="Optional and inactive. Not available with Editor access."
          />
        </ul>
        <Button className="mt-3" onClick={() => setView('diagnostics')}>
          Open diagnostics
        </Button>
      </Card>
      <Card title="Activity detail">
        <label className="flex items-center justify-between gap-3">
          <span className="text-ink-mute">Record events at or above</span>
          <select
            value={status.settings.logLevel}
            onChange={(event) =>
              void run(
                {
                  type: 'settings.update',
                  patch: { logLevel: LogLevelSchema.parse(event.target.value) },
                },
                'Setting saved.',
              )
            }
            className="h-8 rounded-lg border border-navy-600 bg-navy-800 px-2"
          >
            {LogLevelSchema.options.map((level) => (
              <option key={level}>{level}</option>
            ))}
          </select>
        </label>
      </Card>
      <p className="px-1 text-[11px] text-ink-mute">
        Version {status.version}. Data stays on this device. Not affiliated with YouTube.
      </p>
    </div>
  );
}

function Integration({ name, enabled, needs }: { name: string; enabled: boolean; needs: string }) {
  return (
    <li className="flex items-start justify-between gap-3">
      <div>
        <p className="font-medium">{name}</p>
        <p className="text-xs text-ink-mute">{needs}</p>
      </div>
      <Badge tone={enabled ? 'ok' : 'neutral'}>{enabled ? 'On' : 'Off'}</Badge>
    </li>
  );
}
