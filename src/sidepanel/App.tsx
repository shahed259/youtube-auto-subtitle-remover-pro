import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { useEffect, type ComponentType } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Header } from './components/Header';
import { Nav } from './components/Nav';
import { Button } from './components/ui';
import { reads } from './data';
import { useStudioWatcher } from './hooks/use-studio-watcher';
import { useWorkerHeartbeat } from './hooks/use-worker-heartbeat';
import { useAppStore, type View } from './store/app-store';
import { Diagnostics } from './views/Diagnostics';
import { Jobs } from './views/Jobs';
import { Overview } from './views/Overview';
import { Reports } from './views/Reports';
import { Review } from './views/Review';
import { SettingsPanel } from './views/SettingsPanel';
import { Videos } from './views/Videos';
import { WorkList } from './views/WorkList';

const VIEWS: Record<View, ComponentType> = {
  overview: Overview,
  worklist: WorkList,
  videos: Videos,
  jobs: Jobs,
  review: Review,
  reports: Reports,
  settings: SettingsPanel,
  diagnostics: Diagnostics,
};

const NOTICE_MS = 5_000;

export function App() {
  const view = useAppStore((s) => s.view);
  const refreshStatus = useAppStore((s) => s.refreshStatus);
  // A failed read is not a reason to take the whole panel down; the stop must stay reachable.
  const settings = useLiveQuery(() => reads.settings.get().catch(() => null));
  useStudioWatcher();

  // Settings can change from another window's panel, so follow storage rather than local clicks.
  useEffect(() => {
    void refreshStatus();
  }, [settings, refreshStatus]);

  const Current = VIEWS[view];
  return (
    <div className="flex h-full flex-col">
      <ErrorBoundary where="header" fallback={<StopOnly />}>
        <Header />
      </ErrorBoundary>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <ErrorBoundary key={view} where={view}>
          <Current />
        </ErrorBoundary>
      </main>
      <ErrorBoundary where="background check" fallback={null}>
        <Heartbeat />
      </ErrorBoundary>
      <NoticeBar />
      <Nav />
    </div>
  );
}

function Heartbeat() {
  useWorkerHeartbeat();
  return null;
}

/** Shown if the header itself fails, so the stop never disappears. */
function StopOnly() {
  const engageStop = useAppStore((s) => s.engageStop);
  return (
    <header className="flex items-center justify-between gap-2 bg-navy-900 px-3.5 py-3">
      <h1 className="text-sm font-semibold">Auto-Subtitle Remover</h1>
      <Button tone="danger" onClick={() => void engageStop()}>
        Stop
      </Button>
    </header>
  );
}

function NoticeBar() {
  const notice = useAppStore((s) => s.notice);
  const dismiss = useAppStore((s) => s.dismissNotice);

  // Errors stay until dismissed.
  useEffect(() => {
    if (notice?.tone !== 'ok') return;
    const timer = setTimeout(dismiss, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, dismiss]);

  return (
    <div aria-live="polite">
      {notice && (
        <div
          className={`flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-medium ${notice.tone === 'ok' ? 'bg-ok/12 text-ok' : 'bg-danger/12 text-danger'}`}
        >
          <p>{notice.text}</p>
          <button type="button" aria-label="Dismiss" onClick={dismiss} className="rounded-md p-1">
            <X aria-hidden size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
