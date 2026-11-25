import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect } from 'react';
import { reads } from '@/sidepanel/data';
import { useAppStore } from '@/sidepanel/store/app-store';

const INTERVAL_MS = 5_000;

/**
 * While a job claims to be running, checks in with the service worker. If Chrome has stopped the
 * worker, this wakes it, and waking makes it mark the job as interrupted instead of leaving the
 * panel showing progress that is not happening.
 */
export function useWorkerHeartbeat(): void {
  const refresh = useAppStore((s) => s.refreshStatus);
  const jobs = useLiveQuery(() => reads.jobs.list());
  const running = jobs?.some((job) => job.state === 'running') ?? false;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void refresh(), INTERVAL_MS);
    return () => clearInterval(timer);
  }, [running, refresh]);
}
