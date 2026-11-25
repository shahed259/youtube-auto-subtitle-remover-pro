/** Personal details and secrets that must never leave the device inside shared evidence. */
export const SENSITIVE_KINDS = [
  'email',
  'phone',
  'token',
  'api-key',
  'cookie',
  'channel-id',
  'video-id',
  'handle',
  'link',
  'long-number',
  'long-code',
] as const;
export type SensitiveKind = (typeof SENSITIVE_KINDS)[number];

export const SENSITIVE_LABEL: Record<SensitiveKind, string> = {
  email: 'email address',
  phone: 'phone number',
  token: 'sign-in token',
  'api-key': 'API key',
  cookie: 'cookie',
  'channel-id': 'channel ID',
  'video-id': 'video ID',
  handle: 'account handle',
  link: 'link',
  'long-number': 'long number',
  'long-code': 'long code',
};

/** Order matters: the first match names the finding. */
const PATTERNS: readonly (readonly [SensitiveKind, RegExp])[] = [
  ['email', /[\w.+-]+(?:@|%40|\s?\[at\]\s?)[\w-]+\.[\w.-]+/i],
  ['cookie', /\b(?:__Secure-|__Host-|SAPISID|APISID|HSID|SSID|LOGIN_INFO|SIDCC)/],
  ['token', /\b(?:Bearer\s+\S|ya29\.|1\/\/0|eyJ[\w-]{8,}\.)|\b(?:ID|XSRF|SESSION)_TOKEN\b/],
  ['api-key', /AIza[\w-]{10,}/],
  ['link', /\b(?:https?|wss?|blob|data):|\bwww\.|\/\/[\w-]+\.\w/i],
  ['channel-id', /\bU[CU][\w-]{22}\b/],
  ['handle', /(?:^|\s)@[\p{L}\p{N}_.-]{3,}/u],
  ['phone', /\+\d[\d\s().-]{6,}\d/],
  ['long-number', /\p{Nd}{6,}/u],
];

/** Random-looking: the shape of a video ID, playlist ID or key rather than of a word. */
export function looksLikeId(word: string): boolean {
  if (word.length < 10) return false;
  const hasDigit = /\d/.test(word);
  const hasUpper = /[A-Z]/.test(word);
  const hasLower = /[a-z]/.test(word);
  if (hasDigit && hasUpper && hasLower) return true;
  // Digits sprinkled between letters: "a1b2c3". A single trailing number ("column-12") is fine.
  if ((word.match(/[a-z]\d|\d[a-z]/gi) ?? []).length >= 3) return true;
  if (/^[0-9a-f]{16,}$/i.test(word)) return true;
  // Eleven characters that keep switching case, as video IDs do and words do not.
  const switches = (word.match(/[a-z][A-Z]|[A-Z][a-z]/g) ?? []).length;
  return word.length === 11 && /^[\w-]+$/.test(word) && switches >= 4;
}

/** Some patterns take time proportional to the square of the length. */
const MAX_SCAN = 1_000;

export function sensitiveIn(text: string): SensitiveKind | null {
  // Too long to look through, so it cannot be called harmless.
  if (text.length > MAX_SCAN) return 'long-code';
  for (const [kind, pattern] of PATTERNS) if (pattern.test(text)) return kind;
  for (const word of text.split(/[^\w-]+/)) {
    if (looksLikeId(word)) return word.length === 11 ? 'video-id' : 'long-code';
  }
  return null;
}
