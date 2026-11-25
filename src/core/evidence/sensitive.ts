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

const WORDLIKE = [
  /^[a-z]{1,30}\d{0,3}$/,
  /^[A-Z]{1,12}\d{0,3}$/,
  /^[A-Z]?[a-z]{2,}(?:[A-Z][a-z]{2,})*\d{0,3}$/,
];

/**
 * Made of ordinary words, such as "row", "style-scope" or "VideoRow2". Anything else is refused: a
 * random ID is not always recognisable as one, but it almost never looks like words.
 */
export function looksLikeWords(value: string): boolean {
  const parts = value.split(/[-_]+/).filter((part) => part !== '');
  if (parts.length === 0 || parts.filter((part) => part.length === 1).length > 1) return false;
  // Single letters and tiny pieces between dashes are how IDs containing dashes come apart.
  // Words can be said aloud. A long run without a vowel cannot.
  if (parts.some((part) => /[b-df-hj-np-tv-xz]{5}/i.test(part))) return false;
  return parts.every((part) => WORDLIKE.some((shape) => shape.test(part)));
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
