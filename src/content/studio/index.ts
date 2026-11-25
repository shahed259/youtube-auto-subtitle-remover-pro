import { parseStudioUrl } from '@/core/domain/studio-url';
import { isReadContextRequest } from '@/core/messaging/content-protocol';

/**
 * Phase 1 content script. It answers one read-only question using the address bar, reads nothing
 * from the DOM, changes nothing, and does nothing until asked.
 */
chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id === chrome.runtime.id && isReadContextRequest(message)) {
    sendResponse(parseStudioUrl(location.href));
  }
  return false;
});
