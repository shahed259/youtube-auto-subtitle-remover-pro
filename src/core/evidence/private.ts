import type { PageNode } from '@/core/studio/contract';
import type { RawNode } from './sanitize';

/**
 * Exact things that must not survive: IDs found on the page itself and words the user names. Kept in
 * memory only. Unlike a pattern, an exact match cannot miss an unusual one.
 */
export type Banned = readonly string[];

export const MIN_PRIVATE_LENGTH = 3;
export const MAX_PRIVATE_WORDS = 40;
const MAX_PRIVATE_LENGTH = 200;
/** More than a Studio page should name. Beyond it a page is refused, never half checked. */
export const MAX_IDS = 500;

const fold = (text: string): string =>
  text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();

export interface PrivateWords {
  words: Banned;
  /** Lines that were not used, so the user is not left believing they were. */
  ignored: number;
}

/** One entry per line. An email or a handle also bans the part before or after the @. */
export function parsePrivateWords(text: string): PrivateWords {
  const words = new Set<string>();
  let ignored = 0;
  for (const line of text.split(/\r?\n/)) {
    const word = fold(line);
    if (word === '') continue;
    if (
      word.length < MIN_PRIVATE_LENGTH ||
      word.length > MAX_PRIVATE_LENGTH ||
      words.size >= MAX_PRIVATE_WORDS
    ) {
      ignored += 1;
      continue;
    }
    words.add(word);
    const part = word.startsWith('@') ? word.slice(1) : word.split('@')[0];
    if (part && part.length >= MIN_PRIVATE_LENGTH) words.add(part);
  }
  return { words: [...words], ignored };
}

/** A slash, an equals sign or a quote, as it is or as it is written inside links and code. */
const BACKSLASH = '[' + String.fromCharCode(92, 92) + ']';
const SLASH = `(?:${BACKSLASH}?/|%2F|${BACKSLASH}u002F)`;
const EQUALS = `(?:=|%3D|${BACKSLASH}u003D)`;
const AND = `(?:[?&;]|%3F|%26|${BACKSLASH}u0026|${BACKSLASH}u003F)`;
const QUOTE = `${BACKSLASH}?["']`;
const ID_CHAR = '[A-Za-z0-9_-]';
const END = `(?!${ID_CHAR})`;
const VIDEO_PATH = `${SLASH}(?:video|shorts|embed|vi|vi_webp)${SLASH}|youtu[.]be${SLASH}`;
const ID_KEY = 'videoId|externalVideoId|channelId|externalChannelId|playlistId';
const ID_PATTERNS = [
  `(?:${VIDEO_PATH})(${ID_CHAR}{11})${END}`,
  `${AND}v${EQUALS}(${ID_CHAR}{11})${END}`,
  `(?:^|[^A-Za-z0-9_-]|%2F|${BACKSLASH}u002F)(UC${ID_CHAR}{22})${END}`,
  `${AND}list${EQUALS}(${ID_CHAR}{12,60})${END}`,
  `${QUOTE}(?:${ID_KEY})${QUOTE} ?: ?${QUOTE}(${ID_CHAR}{11,60})`,
].map((source) => new RegExp(source, 'gi'));

/**
 * IDs the saved file names anywhere: head, body, links, settings or code. The code is searched, never
 * run or kept. More than `MAX_IDS` means there were too many to check; the caller must refuse the page.
 */
export function idsIn(root: RawNode, source = ''): Banned {
  const ids = new Set<string>();
  const search = (text: string) => {
    for (const pattern of ID_PATTERNS) {
      for (const [, id] of text.matchAll(pattern)) {
        if (id && ids.size <= MAX_IDS) ids.add(id.toLowerCase());
      }
    }
  };
  // The file as written covers the head; the parsed page covers values written with entities.
  search(source);
  const pending: RawNode[] = [root];
  for (let node = pending.pop(); node; node = pending.pop()) {
    for (const [, value] of node.attrs) search(value);
    for (const child of node.children) {
      if (typeof child === 'string') search(child);
      else pending.push(child);
    }
  }
  return [...ids];
}

/** Pages repeat the same few values thousands of times. Forgotten with the list they belong to. */
const answers = new WeakMap<Banned, Map<string, boolean>>();
const MAX_ANSWERS = 20_000;

export function isBanned(value: string, banned: Banned): boolean {
  if (banned.length === 0 || value === '') return false;
  let known = answers.get(banned);
  if (!known) {
    known = new Map();
    answers.set(banned, known);
  }
  const answer = known.get(value);
  if (answer !== undefined) return answer;
  const text = fold(value);
  const found = banned.some((word) => text.includes(word));
  if (known.size < MAX_ANSWERS && value.length <= 200) known.set(value, found);
  return found;
}

/** How many of the banned things are still somewhere in a page: names, values and wording. */
export function remaining(root: PageNode, banned: Banned): number {
  const left = new Set(banned);
  const pending: PageNode[] = [root];
  for (let node = pending.pop(); node && left.size > 0; node = pending.pop()) {
    const strings = [node.tag, ...node.text, ...Object.entries(node.attrs).flat()].map(fold);
    for (const word of left) if (strings.some((text) => text.includes(word))) left.delete(word);
    pending.push(...node.children);
  }
  return banned.length - left.size;
}

/** How many of the user's words the saved page contains at all. Zero suggests a misspelling. */
export function presentIn(root: RawNode, words: Banned): number {
  const left = new Set(words);
  const pending: RawNode[] = [root];
  for (let node = pending.pop(); node && left.size > 0; node = pending.pop()) {
    const strings = node.attrs.map(([, value]) => fold(value));
    for (const child of node.children) {
      if (typeof child === 'string') strings.push(fold(child));
      else pending.push(child);
    }
    for (const word of left) if (strings.some((text) => text.includes(word))) left.delete(word);
  }
  return words.length - left.size;
}
