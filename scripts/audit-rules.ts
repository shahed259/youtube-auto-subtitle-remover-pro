/**
 * What the built extension may contain. Checks the files that ship, not the source: a dependency or
 * the bundler could add something the source never mentions.
 *
 * Changing an expectation here is a security decision: update docs/SECURITY.md with it.
 */
import { EXTENSION_PAGE_CSP, STUDIO_MATCH } from '../src/manifest/manifest.ts';

/** Path inside `dist`, with forward slashes, to its text. Binary files map to an empty string. */
export type BuiltFiles = ReadonlyMap<string, string>;

const MANIFEST_KEYS = [
  'manifest_version',
  'name',
  'short_name',
  'version',
  'description',
  'minimum_chrome_version',
  'permissions',
  'host_permissions',
  'background',
  'side_panel',
  'action',
  'icons',
  'content_scripts',
  'content_security_policy',
];

const ALLOWED_FILES = [
  /^manifest\.json$/,
  /^sidepanel\.html$/,
  /^background\.js$/,
  /^studio\.js$/,
  /^assets\/sidepanel-[\w-]+\.(?:js|css)$/,
  /^icons\/icon-(?:16|32|48|128)\.png$/,
];

const REQUIRED_FILES = [
  ...['manifest.json', 'sidepanel.html', 'background.js', 'studio.js'],
  ...[16, 32, 48, 128].map((size) => `icons/icon-${size}.png`),
];

/** Every browser API each script may touch. Anything new must be looked at by a person. */
const CHROME_APIS: Record<'background' | 'panel' | 'content', ReadonlySet<string>> = {
  background: new Set([
    'permissions.contains',
    'runtime.getManifest',
    'runtime.getPlatformInfo',
    'runtime.getURL',
    'runtime.id',
    'runtime.onInstalled',
    'runtime.onMessage',
    'runtime.onStartup',
    'sidePanel.setPanelBehavior',
    'tabs.query',
    'tabs.sendMessage',
  ]),
  panel: new Set([
    'runtime.getManifest',
    'runtime.sendMessage',
    'tabs.onActivated',
    'tabs.onUpdated',
  ]),
  content: new Set(['runtime.id', 'runtime.onMessage']),
};

/** Addresses that appear as text in libraries (error links, XML names). None is ever requested. */
const KNOWN_ADDRESSES = new Set([
  'bit.ly',
  'tinyurl.com',
  'json-schema.org',
  'react.dev',
  'www.w3.org',
  'studio.youtube.com',
]);

const FORBIDDEN_EVERYWHERE: readonly (readonly [string, RegExp])[] = [
  ['eval', /\beval\s*\(/],
  ['new Function', /\bnew\s+Function\s*\(/],
  ['fetch', /(?<![\w$.])fetch\s*\(|(?:globalThis|window|self)\s*\.\s*fetch\b/],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['WebSocket', /\bWebSocket\b/],
  ['EventSource', /\bEventSource\b/],
  ['WebTransport', /\bWebTransport\b/],
  ['RTCPeerConnection', /\bRTCPeerConnection\b/],
  ['sendBeacon', /\bsendBeacon\b/],
  ['importScripts', /\bimportScripts\b/],
  ['dynamic import of an address', /\bimport\s*\(\s*["'`](?:https?:|\/\/|data:|blob:)/],
  ['document.cookie', /\bdocument\s*\.\s*cookie\b/],
  ['cookieStore', /\bcookieStore\b/],
  ['credential access', /navigator\s*\.\s*credentials\b/],
  ['indirect browser API access', /\bchrome\s*\[/],
  ['Google API key', /AIza[\w-]{30,}/],
  ['OAuth token or secret', /ya29\.|GOCSPX-|client_secret|apps\.googleusercontent\.com/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['private YouTube endpoint', /youtubei|innertube/i],
  ['source map', /[#@]\s*sourceMappingURL=/],
];

/** The content script runs inside YouTube Studio, outside the extension's CSP. */
const FORBIDDEN_IN_CONTENT: readonly (readonly [string, RegExp])[] = [
  ['page access', /\bdocument\b/],
  ['page events or clicks', /\.(?:click|dispatchEvent|submit)\s*\(/],
  ['page storage', /\b(?:localStorage|sessionStorage|indexedDB|caches)\b/],
  ['page variables', /\b(?:ytcfg|yt\.config|__NEXT_DATA__)\b/],
  ['navigation', /\b(?:history|navigation)\s*\.|location\s*\.\s*(?:assign|replace)\b/],
];
const CONTENT_MAX_BYTES = 4_000;

function scriptKind(path: string): keyof typeof CHROME_APIS | null {
  if (!path.endsWith('.js')) return null;
  if (path === 'studio.js') return 'content';
  return path === 'background.js' ? 'background' : 'panel';
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function manifestProblems(text: string, version: string): string[] {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return ['manifest.json is not valid JSON'];
  }
  const problems: string[] = [];
  const expect = (what: string, actual: unknown, wanted: unknown) => {
    if (!same(actual, wanted)) problems.push(`manifest: ${what} is ${JSON.stringify(actual)}`);
  };
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_KEYS.includes(key)) problems.push(`manifest: unexpected key "${key}"`);
  }
  expect('manifest_version', manifest['manifest_version'], 3);
  expect('version', manifest['version'], version);
  expect('permissions', manifest['permissions'], ['sidePanel']);
  expect('host_permissions', manifest['host_permissions'], [STUDIO_MATCH]);
  expect('background', manifest['background'], { service_worker: 'background.js', type: 'module' });
  expect('side_panel', manifest['side_panel'], { default_path: 'sidepanel.html' });
  expect('content_scripts', manifest['content_scripts'], [
    { matches: [STUDIO_MATCH], js: ['studio.js'], run_at: 'document_idle', all_frames: false },
  ]);
  expect('content_security_policy', manifest['content_security_policy'], {
    extension_pages: EXTENSION_PAGE_CSP,
  });
  const csp = new Map(
    EXTENSION_PAGE_CSP.split('; ').map((directive) => {
      const [name = '', ...values] = directive.split(' ');
      return [name, values.join(' ')];
    }),
  );
  for (const [name, wanted] of [
    ['default-src', "'none'"],
    ['script-src', "'self'"],
    ['connect-src', "'self'"],
    ['object-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', "'none'"],
  ] as const) {
    if (csp.get(name) !== wanted) problems.push(`CSP: ${name} is ${csp.get(name) ?? 'missing'}`);
  }
  return problems;
}

function pageProblems(html: string): string[] {
  const problems: string[] = [];
  if (/<script\b(?![^>]*\bsrc=)/i.test(html)) problems.push('sidepanel.html: inline script');
  if (/<style\b|\sstyle\s*=/i.test(html)) problems.push('sidepanel.html: inline style');
  if (/\son[a-z]+\s*=/i.test(html)) problems.push('sidepanel.html: inline event handler');
  if (/<(?:iframe|object|embed|base|form)\b/i.test(html)) problems.push('sidepanel.html: frame');
  if (/(?:src|href)\s*=\s*["']?(?:https?:|\/\/)/i.test(html)) {
    problems.push('sidepanel.html: remote resource');
  }
  return problems;
}

function scriptProblems(path: string, code: string): string[] {
  const kind = scriptKind(path);
  if (!kind) return [];
  const problems: string[] = [];
  for (const [name, pattern] of FORBIDDEN_EVERYWHERE) {
    if (pattern.test(code)) problems.push(`${path}: ${name}`);
  }
  for (const [, api = ''] of code.matchAll(/\bchrome\??\.(\w+(?:\??\.\w+)?)/g)) {
    const name = api.replace('?', '');
    if (!CHROME_APIS[kind].has(name)) problems.push(`${path}: unapproved API chrome.${name}`);
  }
  for (const [, host = ''] of code.matchAll(/\bhttps?:\/\/([a-z0-9.-]+)/gi)) {
    if (!KNOWN_ADDRESSES.has(host)) problems.push(`${path}: unknown address ${host}`);
  }
  if (kind === 'content') {
    for (const [name, pattern] of FORBIDDEN_IN_CONTENT) {
      if (pattern.test(code)) problems.push(`${path}: ${name}`);
    }
    if (code.length > CONTENT_MAX_BYTES) problems.push(`${path}: larger than expected`);
  }
  return problems;
}

/** Everything wrong with a build. Empty means it is exactly what was approved. */
export function auditBuild(files: BuiltFiles, version: string): string[] {
  const problems: string[] = [];
  for (const path of files.keys()) {
    if (!ALLOWED_FILES.some((pattern) => pattern.test(path))) {
      problems.push(`unexpected file: ${path}`);
    }
  }
  for (const required of REQUIRED_FILES) {
    if (!files.has(required)) problems.push(`missing file: ${required}`);
  }
  problems.push(...manifestProblems(files.get('manifest.json') ?? '', version));
  problems.push(...pageProblems(files.get('sidepanel.html') ?? ''));
  for (const [path, text] of files) problems.push(...scriptProblems(path, text));
  for (const [path, text] of files) {
    if (path.endsWith('.css') && /@import|url\(\s*["']?(?:https?:|\/\/)/i.test(text)) {
      problems.push(`${path}: remote resource`);
    }
  }
  return [...new Set(problems)];
}
