/** Chrome stops an idle service worker after 30 seconds; any extension API call resets that. */
const INTERVAL_MS = 20_000;

export function keepAwake(): () => void {
  const timer = setInterval(() => void chrome.runtime.getPlatformInfo(), INTERVAL_MS);
  return () => clearInterval(timer);
}
