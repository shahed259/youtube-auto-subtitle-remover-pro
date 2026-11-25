import type { PageNode } from '@/core/studio/contract';
import { isBanned, type Banned } from './private';
import { looksLikeId, looksLikeWords, sensitiveIn, type SensitiveKind } from './sensitive';

/** A page the user saved, as plain data. Lives in memory only and is never stored. */
export interface RawNode {
  tag: string;
  attrs: readonly (readonly [string, string])[];
  children: readonly (RawNode | string)[];
}

export const MAX_NODES = 60_000;
export const MAX_DEPTH = 200;
export const MAX_KEPT_LENGTH = 60;

/** Dropped with everything inside them: code, settings, and places that hold secrets. */
const DROPPED = new Set([
  ...['script', 'style', 'noscript', 'template', 'iframe', 'frame', 'object', 'embed', 'head'],
  ...['link', 'meta', 'base', 'title', 'textarea', 'select', 'datalist', 'portal'],
]);
/** Kept as an empty marker: their place matters, their content never does. */
const EMPTIED = new Set([
  ...['svg', 'img', 'picture', 'video', 'audio', 'source', 'canvas', 'math', 'map', 'track'],
]);

/** Values made of fixed words set by the page, not by people. */
const TOKEN_ATTRS = new Set([
  ...['id', 'class', 'role', 'type', 'slot', 'test-id', 'data-testid', 'dir', 'part'],
]);
const STATE_ATTRS = new Set([
  ...['hidden', 'disabled', 'checked', 'selected', 'open', 'readonly', 'required'],
  ...['aria-checked', 'aria-selected', 'aria-expanded', 'aria-hidden', 'aria-disabled'],
  ...['aria-haspopup', 'aria-pressed', 'aria-level', 'aria-rowindex', 'aria-colindex'],
]);
/** Wording shown or read aloud: treated exactly like visible text. */
const TEXT_ATTRS = new Set(['aria-label', 'title', 'alt', 'placeholder', 'label', 'lang']);
/** Dropped with their name: they hold code or an identity by design. */
const FORBIDDEN_ATTR = /^on|token|session|auth|secret|cookie|nonce|email|user|account|key$/i;

const TAG = /^[a-z][a-z0-9-]{0,60}$/;
const ATTR = /^[a-z][a-z0-9-]{0,60}$/;
const WORD = /^[A-Za-z_][\w-]{0,60}$/;
const STATE = /^(?:true|false|mixed|menu|listbox|dialog|grid|tree|page|\d{1,4})?$/;

export interface RemovedCounts {
  elements: number;
  values: number;
  texts: number;
  /** Values that contained an ID from the page or a word the user named. */
  banned: number;
  sensitive: Partial<Record<SensitiveKind, number>>;
}

export interface Sanitized {
  root: PageNode;
  nodes: number;
  removed: RemovedCounts;
}

export class EvidenceError extends Error {}

function isSafeToken(word: string): boolean {
  return WORD.test(word) && looksLikeWords(word) && !looksLikeId(word) && !sensitiveIn(word);
}

export const tidy = (text: string): string => text.replace(/\s+/gu, ' ').trim();

/** Whether a piece of wording may be offered to the user to keep. */
export function keepable(text: string): boolean {
  return text.length > 0 && text.length <= MAX_KEPT_LENGTH && sensitiveIn(text) === null;
}

export interface TextCandidate {
  text: string;
  count: number;
}

function assertBounds(nodes: number, depth: number): void {
  if (nodes > MAX_NODES)
    throw new EvidenceError('The page is too large. Save a smaller part of it.');
  if (depth > MAX_DEPTH) throw new EvidenceError('The page is nested too deeply to read safely.');
}

/**
 * Short wording found on the page, most frequent first. Nothing is kept unless the user picks it:
 * video titles and names look the same as labels to a program.
 */
export function textCandidates(root: RawNode, banned: Banned = [], limit = 300): TextCandidate[] {
  const counts = new Map<string, number>();
  const add = (value: string) => {
    const text = tidy(value);
    if (keepable(text) && !isBanned(text, banned)) counts.set(text, (counts.get(text) ?? 0) + 1);
  };
  let nodes = 0;
  const visit = (node: RawNode, depth: number) => {
    nodes += 1;
    assertBounds(nodes, depth);
    if (DROPPED.has(node.tag) || EMPTIED.has(node.tag)) return;
    for (const [name, value] of node.attrs) if (TEXT_ATTRS.has(name)) add(value);
    for (const child of node.children) {
      if (typeof child === 'string') add(child);
      else visit(child, depth + 1);
    }
  };
  visit(root, 0);
  return [...counts]
    .map(([text, count]) => ({ text, count }))
    .sort((a, b) => b.count - a.count || (a.text < b.text ? -1 : 1))
    .slice(0, limit);
}

/**
 * Keeps the structure of a page and removes everything else. An allowlist, not a blocklist: a value
 * survives only if it is known to be harmless, and wording only if the user chose it. Nothing that
 * contains a banned ID or word survives at all, whatever else says it may.
 */
export function sanitize(root: RawNode, keep: ReadonlySet<string>, banned: Banned = []): Sanitized {
  const removed: RemovedCounts = { elements: 0, values: 0, texts: 0, banned: 0, sensitive: {} };
  let nodes = 0;

  const note = (value: string) => {
    if (isBanned(value.slice(0, 2_000), banned)) removed.banned += 1;
    const kind = sensitiveIn(value.slice(0, 500));
    if (kind) removed.sensitive[kind] = (removed.sensitive[kind] ?? 0) + 1;
  };
  const wording = (value: string): string | null => {
    const text = tidy(value);
    if (text === '') return null;
    if (keep.has(text) && keepable(text) && !isBanned(text, banned)) return text;
    removed.texts += 1;
    note(text);
    return null;
  };
  const attributes = (node: RawNode): Record<string, string> => {
    const attrs: Record<string, string> = {};
    for (const [name, value] of node.attrs) {
      const refused = !ATTR.test(name) || FORBIDDEN_ATTR.test(name) || sensitiveIn(name) !== null;
      if (refused || isBanned(name, banned)) {
        removed.values += 1;
        note(value);
      } else if (TOKEN_ATTRS.has(name)) {
        const words = value.split(/\s+/).filter((w) => w !== '');
        // A private phrase can be spread over several words, so the whole value counts too.
        const whole = isBanned(value, banned);
        const safe = whole ? [] : words.filter((w) => isSafeToken(w) && !isBanned(w, banned));
        if (safe.length < words.length) {
          removed.values += words.length - safe.length;
          note(value);
        }
        attrs[name] = safe.join(' ');
      } else if (STATE_ATTRS.has(name)) {
        attrs[name] = STATE.test(value) ? value : '';
      } else if (TEXT_ATTRS.has(name)) {
        attrs[name] = wording(value) ?? '';
      } else {
        // The presence of an attribute can matter; its value might be anything.
        attrs[name] = '';
        if (value !== '') {
          removed.values += 1;
          note(value);
        }
      }
    }
    return attrs;
  };
  const visit = (node: RawNode, depth: number): PageNode | null => {
    nodes += 1;
    assertBounds(nodes, depth);
    if (DROPPED.has(node.tag) || !TAG.test(node.tag) || isBanned(node.tag, banned)) {
      removed.elements += 1;
      for (const child of node.children) if (typeof child === 'string') note(child);
      return null;
    }
    const attrs = attributes(node);
    if (EMPTIED.has(node.tag)) return { tag: node.tag, attrs, text: [], children: [] };
    const text: string[] = [];
    const children: PageNode[] = [];
    for (const child of node.children) {
      if (typeof child === 'string') {
        const kept = wording(child);
        if (kept !== null) text.push(kept);
      } else {
        const clean = visit(child, depth + 1);
        if (clean) children.push(clean);
      }
    }
    return { tag: node.tag, attrs, text, children };
  };

  const clean = visit(root, 0);
  if (!clean) throw new EvidenceError('There is no page content to keep.');
  return { root: clean, nodes: countNodes(clean), removed };
}

export function countNodes(node: PageNode): number {
  return node.children.reduce((total, child) => total + countNodes(child), 1);
}

export function* walk(node: PageNode): Generator<PageNode> {
  yield node;
  for (const child of node.children) yield* walk(child);
}

/** Every reason a sanitized page is not clean. Used on files that come back in, which anyone may have edited. */
export function sanitizationProblems(root: PageNode): string[] {
  const problems = new Set<string>();
  for (const node of walk(root)) {
    if (!TAG.test(node.tag) || DROPPED.has(node.tag)) problems.add(`Element <${node.tag}>`);
    for (const text of node.text) {
      const kind = sensitiveIn(text);
      if (kind) problems.add(`Text that looks like a ${kind}`);
      else if (text !== tidy(text) || !keepable(text)) problems.add('Text that is too long');
    }
    for (const [name, value] of Object.entries(node.attrs)) {
      if (!ATTR.test(name) || FORBIDDEN_ATTR.test(name)) problems.add(`Attribute ${name}`);
      else if (value === '') continue;
      else if (TEXT_ATTRS.has(name)) {
        if (!keepable(value)) problems.add(`Wording in ${name}`);
      } else if (STATE_ATTRS.has(name)) {
        if (!STATE.test(value)) problems.add(`Value of ${name}`);
      } else if (TOKEN_ATTRS.has(name)) {
        if (value.split(' ').some((w) => !isSafeToken(w))) problems.add(`Value of ${name}`);
      } else problems.add(`Value of ${name}`);
    }
  }
  return [...problems];
}
