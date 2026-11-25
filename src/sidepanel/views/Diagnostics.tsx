import { useState } from 'react';
import { ConnectionChecks } from '@/sidepanel/components/diagnostics/ConnectionChecks';
import { EvidenceTools } from '@/sidepanel/components/diagnostics/EvidenceTools';
import { StoredData } from '@/sidepanel/components/diagnostics/StoredData';

const TABS = [
  { value: 'connection', label: 'Connection', Content: ConnectionChecks },
  { value: 'evidence', label: 'Evidence', Content: EvidenceTools },
  { value: 'data', label: 'Stored data', Content: StoredData },
] as const;

/** Read-only checks. Nothing here opens, reads or changes a YouTube page. */
export function Diagnostics() {
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>('connection');
  const Content = TABS.find(({ value }) => value === tab)?.Content ?? ConnectionChecks;

  return (
    <>
      <div className="px-3.5 pt-3.5">
        <h2 className="mb-2 text-base font-semibold">Diagnostics</h2>
        <div role="group" aria-label="Section" className="flex gap-1">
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
      </div>
      <div className="flex flex-col gap-3 p-3.5">
        <Content />
      </div>
    </>
  );
}
