import { EvidenceError, MAX_DEPTH, MAX_NODES, type RawNode } from '@/core/evidence/sanitize';

/**
 * Turns the text of a saved page into plain data. The parsed document has no window: scripts never
 * run and nothing is loaded. The text itself is let go as soon as this returns.
 */
export function readSavedPage(html: string): RawNode {
  // Inline styles are dropped anyway; removing them first keeps the browser from reporting each one
  // as blocked by the extension's own rules.
  const body = new DOMParser().parseFromString(withoutInlineStyles(html), 'text/html').body;
  let nodes = 0;
  const convert = (element: Element, depth: number): RawNode => {
    nodes += 1;
    if (nodes > MAX_NODES) {
      throw new EvidenceError('The page is too large. Save a smaller part of it.');
    }
    if (depth > MAX_DEPTH) {
      throw new EvidenceError('The page is nested too deeply to read safely.');
    }
    const children: (RawNode | string)[] = [];
    for (const child of element.childNodes) {
      if (child instanceof Element) children.push(convert(child, depth + 1));
      else if (child instanceof Text) children.push(child.data);
    }
    return {
      tag: element.localName,
      attrs: [...element.attributes].map((attr) => [attr.name, attr.value] as const),
      children,
    };
  };
  return convert(body, 0);
}

function withoutInlineStyles(html: string): string {
  return html.replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
}
