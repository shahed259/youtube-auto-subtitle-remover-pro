import type { PageFacts, PilotProblem } from '@/core/evidence/pilot';
import { idsIn, MAX_IDS, type Banned } from '@/core/evidence/private';
import { MAX_DEPTH, MAX_NODES, type RawNode } from '@/core/evidence/sanitize';

/** Saved pages carry a lot of code that is dropped at once, so this is larger than a result may be. */
export const MAX_PAGE_BYTES = 40_000_000;

export interface SavedPage {
  facts: PageFacts;
  problem: PilotProblem | null;
  page: RawNode | null;
  /** Every ID the whole file names, not only the part that is kept. */
  ids: Banned;
}

/**
 * Turns the text of a saved page into plain data. The parsed document has no window: scripts never
 * run and nothing is loaded. The text itself is let go as soon as this returns.
 */
export function readSavedPage(html: string): SavedPage {
  // Inline styles are dropped anyway; removing them first keeps the browser from reporting each one
  // as blocked by the extension's own rules.
  const { body } = new DOMParser().parseFromString(withoutInlineStyles(html), 'text/html');
  const facts = measure(body, html.length);
  const problem = problemWith(facts);
  if (problem) return { facts, problem, page: null, ids: [] };
  const page = convert(body);
  const ids = idsIn(page, html);
  return ids.length > MAX_IDS
    ? { facts, problem: 'too-many-ids', page: null, ids: [] }
    : { facts, problem: null, page, ids };
}

function problemWith({ elements, depth }: PageFacts): PilotProblem | null {
  if (elements > MAX_NODES) return 'too-many-elements';
  if (depth > MAX_DEPTH) return 'too-deep';
  return elements <= 1 ? 'empty' : null;
}

/** Counts without recursion, so a hostile page cannot exhaust the stack. */
function measure(body: HTMLElement, length: number): PageFacts {
  let elements = 0;
  let deepest = 0;
  let closedParts = 0;
  let frames = 0;
  const custom = new Set<string>();
  const pending: [Element, number][] = [[body, 0]];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [element, depth] = next;
    const tag = element.localName;
    elements += 1;
    deepest = Math.max(deepest, depth);
    if (tag.includes('-')) custom.add(tag);
    if (tag === 'template') closedParts += 1;
    if (tag === 'iframe' || tag === 'frame') frames += 1;
    for (const child of element.children) pending.push([child, depth + 1]);
  }
  return {
    kilobytes: Math.round(length / 1_024),
    elements,
    depth: deepest,
    customElementTypes: custom.size,
    closedParts,
    frames,
  };
}

function convert(element: Element): RawNode {
  const children: (RawNode | string)[] = [];
  for (const child of element.childNodes) {
    if (child instanceof Element) children.push(convert(child));
    else if (child instanceof Text) children.push(child.data);
  }
  return {
    tag: element.localName,
    attrs: [...element.attributes].map((attr) => [attr.name, attr.value] as const),
    children,
  };
}

function withoutInlineStyles(html: string): string {
  return html.replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
}
