import { useEffect } from 'react';
import { useAppStore } from '@/sidepanel/store/app-store';

/** Re-checks the Studio page when the user switches tabs, returns here, or the page navigates. */
export function useStudioWatcher(): void {
  const refresh = useAppStore((s) => s.refreshStudio);

  useEffect(() => {
    const onActivated = () => void refresh();
    const onUpdated = (_id: number, change: { status?: string; url?: string }) => {
      if (change.status === 'complete' || change.url !== undefined) void refresh();
    };
    void refresh();
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    window.addEventListener('focus', onActivated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      window.removeEventListener('focus', onActivated);
    };
  }, [refresh]);
}
