import { parseStudioUrl } from '@/core/domain/studio-url';
import { CONTENT_PROTOCOL, isReadContextRequest } from '@/core/messaging/content-protocol';

/**
 * It answers one read-only question using the address bar, reads nothing from the DOM, changes
 * nothing, and does nothing until asked. The build shows which version is really in the tab.
 */
chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id === chrome.runtime.id && isReadContextRequest(message)) {
    const context = parseStudioUrl(location.href);
    sendResponse({ protocol: CONTENT_PROTOCOL, build: __BUILD_ID__, context });
  }
  return false;
});
