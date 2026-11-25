/**
 * Only this extension's own pages may issue commands. A content script shares the extension id but
 * runs inside a web page, so its sender URL is the page's and is rejected here.
 */
export function isExtensionPage(
  sender: chrome.runtime.MessageSender,
  extensionId: string,
  extensionOrigin: string,
): boolean {
  return sender.id === extensionId && sender.url?.startsWith(extensionOrigin) === true;
}
