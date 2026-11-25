/** Single source of truth for the MV3 manifest. Emitted to dist/ by scripts/build.ts. */

/**
 * `connect-src 'self'` is a hard technical control, not a style choice: the browser itself refuses
 * any request from the extension's own pages or service worker to YouTube or anyone else.
 */
export const EXTENSION_PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export const STUDIO_MATCH = 'https://studio.youtube.com/*';

export function createManifest(version: string) {
  const icons = {
    '16': 'icons/icon-16.png',
    '32': 'icons/icon-32.png',
    '48': 'icons/icon-48.png',
    '128': 'icons/icon-128.png',
  };
  return {
    manifest_version: 3,
    name: 'YouTube Auto-Subtitle Bulk Remover Pro',
    short_name: 'Auto-Sub Remover',
    version,
    description:
      'Audit-first tool for identifying automatically generated subtitle tracks. Read-only by default.',
    minimum_chrome_version: '120',
    permissions: ['sidePanel'],
    host_permissions: [STUDIO_MATCH],
    background: { service_worker: 'background.js', type: 'module' },
    side_panel: { default_path: 'sidepanel.html' },
    action: { default_title: 'Open Auto-Subtitle Bulk Remover Pro', default_icon: icons },
    icons,
    content_scripts: [
      { matches: [STUDIO_MATCH], js: ['studio.js'], run_at: 'document_idle', all_frames: false },
    ],
    content_security_policy: { extension_pages: EXTENSION_PAGE_CSP },
  } as const;
}
