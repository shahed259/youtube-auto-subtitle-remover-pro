import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import {
  createReport,
  REPORT_INFO,
  REPORT_KINDS,
  reportFileName,
  serializeReport,
  type ReportFormat,
  type ReportKind,
} from '@/core/reporting/reports';
import { LoadDemoButton } from '@/sidepanel/components/DemoButton';
import { Button, Card, EmptyState } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { saveFile } from '@/sidepanel/download';
import { plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';
import { ActivityLog } from './ActivityLog';

const TABS = [
  { value: 'export', label: 'Export' },
  { value: 'activity', label: 'Activity' },
] as const;

export function Reports() {
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>('export');

  return (
    <>
      <div role="group" aria-label="Section" className="flex gap-1 px-3.5 pt-3.5">
        {TABS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
            className="min-h-7 rounded-md px-2.5 text-xs font-medium text-ink-mute transition-colors hover:text-ink aria-pressed:bg-violet-500/15 aria-pressed:text-violet-300"
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'export' ? <Export /> : <ActivityLog />}
    </>
  );
}

function Export() {
  const channel = useLiveQuery(() => reads.inventory.channels())?.[0];
  const version = useAppStore((s) => s.status?.version);
  const notify = useAppStore((s) => s.notify);
  const [busy, setBusy] = useState(false);

  if (!channel || !version) {
    return (
      <EmptyState
        title="Nothing to export"
        text="Load the offline demo channel and run an audit."
        action={<LoadDemoButton />}
      />
    );
  }

  const save = async (kind: ReportKind, format: ReportFormat) => {
    setBusy(true);
    try {
      const data = await reads.reports.snapshot(channel.channelId);
      if (!data) throw new Error('No data');
      const report = createReport(kind, data, {
        generatedAt: new Date().toISOString(),
        appVersion: version,
      });
      if (report.rows.length === 0) {
        notify({ tone: 'error', text: `${report.title} has no rows yet, so nothing was saved.` });
        return;
      }
      saveFile(reportFileName(report, format), serializeReport(report, format), format);
      notify({
        tone: 'ok',
        text: `${report.title}: ${plural(report.rows.length, 'row')} exported.`,
      });
    } catch {
      notify({ tone: 'error', text: 'The report could not be created. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <p className="text-ink-mute">
        Files are made on this device.{' '}
        {channel.source === 'mock' && 'Demo files are named DEMO and every row says so.'}
      </p>
      {REPORT_KINDS.map((kind) => (
        <Card key={kind} title={REPORT_INFO[kind].title}>
          <p className="mb-2.5 text-xs text-ink-mute">{REPORT_INFO[kind].text}</p>
          <div className="flex gap-2">
            {(['csv', 'json'] as const).map((format) => (
              <Button
                key={format}
                disabled={busy}
                aria-label={`${REPORT_INFO[kind].title} as ${format.toUpperCase()}`}
                onClick={() => void save(kind, format)}
              >
                {format.toUpperCase()}
              </Button>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}
