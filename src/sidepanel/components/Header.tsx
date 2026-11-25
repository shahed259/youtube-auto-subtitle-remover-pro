import { OctagonX, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useAppStore } from '@/sidepanel/store/app-store';
import { DemoStrip } from './DemoStrip';
import { Badge, Button } from './ui';

export function Header() {
  const status = useAppStore((s) => s.status);
  const engageStop = useAppStore((s) => s.engageStop);
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const stopped = status?.settings.emergencyStop ?? false;

  return (
    <header className="border-b border-navy-700/70 bg-navy-900">
      <div className="flex items-center gap-2.5 px-3.5 py-3">
        <img src="icons/icon-48.png" alt="" className="size-8 rounded-lg" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">Auto-Subtitle Remover</h1>
          <div className="mt-0.5">
            <Badge tone="violet">
              <ShieldCheck aria-hidden size={12} /> Audit only
            </Badge>
          </div>
        </div>
        <button
          type="button"
          aria-label="Settings"
          aria-pressed={view === 'settings'}
          onClick={() => setView(view === 'settings' ? 'overview' : 'settings')}
          className="rounded-md p-1.5 text-ink-mute transition-colors hover:bg-navy-700 hover:text-ink aria-pressed:text-violet-300"
        >
          <SlidersHorizontal aria-hidden size={16} />
        </button>
        {!stopped && (
          <Button tone="danger" onClick={() => void engageStop()}>
            <OctagonX aria-hidden size={14} /> Stop
          </Button>
        )}
      </div>
      {stopped && <StopBanner />}
      <DemoStrip />
    </header>
  );
}

/** Releasing takes two deliberate clicks; engaging takes one. */
function StopBanner() {
  const run = useAppStore((s) => s.run);
  const [confirming, setConfirming] = useState(false);

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 bg-danger/12 px-3.5 py-2.5"
    >
      <p className="text-xs font-medium text-danger">
        {confirming ? 'Allow operations to run again?' : 'Emergency stop is engaged.'}
      </p>
      {confirming ? (
        <div className="flex gap-1.5">
          <Button onClick={() => setConfirming(false)}>Keep stopped</Button>
          <Button
            tone="danger"
            onClick={() => void run({ type: 'safety.releaseStop' }, 'Emergency stop released.')}
          >
            Confirm release
          </Button>
        </div>
      ) : (
        <Button onClick={() => setConfirming(true)}>Release</Button>
      )}
    </div>
  );
}
