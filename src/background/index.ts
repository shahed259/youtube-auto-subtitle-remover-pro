import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { getReadAdapter, getSimulatedRemover } from '@/adapters/registry';
import { AppDatabase } from '@/data/db';
import { keepAwake } from './keep-awake';
import { createRouter } from './router';
import { isExtensionPage } from './sender';
import { createServices } from './services';
import { readStudioConnection, readStudioContext } from './studio-tab';

// Listeners are registered synchronously so Chrome can wake the worker for any of them.
const services = createServices(new AppDatabase(), {
  version: __APP_VERSION__,
  createDemoAdapter: (size) => new MockStudioAdapter(size),
  getReadAdapter: (source, simState) => getReadAdapter(source, simState),
  getSimulatedRemover,
  readStudioContext,
  readStudioConnection,
  keepAwake,
});
const dispatch = createRouter(services);

// Nothing that goes wrong in the background may go wrong silently.
self.addEventListener('unhandledrejection', (event) => {
  void services.logger.log('error', 'worker.unhandled', { cause: event.reason as unknown });
});

// Runs on every worker start, including the one Chrome triggers at browser startup below.
services.queue.ready().catch((error: unknown) => {
  void services.logger.log('error', 'queue.recovery-failed', { cause: error });
});
/**
 * After a browser restart, or after the extension was reloaded or updated, a removal session waits for
 * the person: they look at where they were, with their channel in front, and resume it themselves.
 * Not on every worker start: Chrome stops an idle worker while the person works in Studio.
 */
function pauseAfterRestart(cause: string): void {
  void services.worklist
    .pauseActive(new Date().toISOString())
    .then((paused) =>
      paused > 0
        ? services.logger.log('warn', 'worklist.paused-after-restart', { paused, cause })
        : undefined,
    )
    .catch((error: unknown) =>
      services.logger.log('error', 'worklist.pause-after-restart-failed', { cause: error }),
    );
}
chrome.runtime.onStartup.addListener(() => pauseAfterRestart('browser-start'));

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error: unknown) => {
  void services.logger.log('error', 'sidepanel.behavior-failed', { cause: error });
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  void services.logger.log('info', 'extension.installed', { reason, version: services.version });
  pauseAfterRestart(reason);
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const trusted = isExtensionPage(sender, chrome.runtime.id, chrome.runtime.getURL(''));
  void dispatch(message, trusted).then(sendResponse);
  return true; // Keeps the channel open for the async response.
});
