import { describe, expect, it } from 'vitest';
import { createManifest, EXTENSION_PAGE_CSP } from '@/manifest/manifest';

/** Any change to these expectations is a security decision: update docs/SECURITY.md with it. */
describe('manifest', () => {
  const manifest = createManifest('1.2.3');

  it('requests only the approved permissions', () => {
    expect(manifest.permissions).toEqual(['sidePanel']);
    expect(manifest.host_permissions).toEqual(['https://studio.youtube.com/*']);
    expect(Object.keys(manifest)).not.toContain('optional_permissions');
    expect(Object.keys(manifest)).not.toContain('externally_connectable');
    expect(Object.keys(manifest)).not.toContain('web_accessible_resources');
  });

  it('runs on YouTube Studio only, in the top frame', () => {
    expect(manifest.content_scripts).toHaveLength(1);
    expect(manifest.content_scripts[0]).toMatchObject({
      matches: ['https://studio.youtube.com/*'],
      all_frames: false,
    });
  });

  it('blocks network egress, eval and remote code', () => {
    expect(EXTENSION_PAGE_CSP).toContain("default-src 'none'");
    expect(EXTENSION_PAGE_CSP).toContain("connect-src 'self'");
    expect(EXTENSION_PAGE_CSP).not.toMatch(/unsafe|https?:|\*/);
  });

  it('stays within Chrome metadata limits', () => {
    expect(manifest.name.length).toBeLessThanOrEqual(75);
    expect(manifest.short_name.length).toBeLessThanOrEqual(30);
    expect(manifest.description.length).toBeLessThanOrEqual(132);
  });
});
