import type { PageNode, Scenario, VerifiedEvidence } from '@/core/studio/contract';
import { VERIFIED_EVIDENCE } from '@/core/studio/registry';
import type { EvidenceBundle } from './bundle';
import { countNodes, walk } from './sanitize';

export interface EvidenceFacts {
  /** `VERIFIED` only for a capture that was reviewed and recorded in the code. */
  status: 'VERIFIED' | 'NOT VERIFIED';
  elements: number;
  customElements: string[];
  wording: string[];
}

/** What a capture contains. Describes it; concludes nothing about YouTube. */
export function inspect(
  bundle: EvidenceBundle,
  registry: readonly VerifiedEvidence[] = VERIFIED_EVIDENCE,
): EvidenceFacts {
  const custom = new Set<string>();
  const wording = new Set<string>();
  for (const node of walk(bundle.page)) {
    if (node.tag.includes('-')) custom.add(node.tag);
    for (const text of wordingOf(node)) wording.add(text);
  }
  const reviewed = registry.some(
    (entry) =>
      entry.digest === bundle.digest &&
      entry.scenario === bundle.declared.scenario &&
      entry.uiLanguage === bundle.declared.uiLanguage,
  );
  return {
    status: reviewed ? 'VERIFIED' : 'NOT VERIFIED',
    elements: countNodes(bundle.page),
    customElements: [...custom].sort(),
    wording: [...wording].sort(),
  };
}

const WORDING_ATTRS = ['aria-label', 'title', 'alt', 'placeholder', 'label'];

function wordingOf(node: PageNode): string[] {
  const attrs = WORDING_ATTRS.flatMap((name) => node.attrs[name] ?? []).filter((v) => v !== '');
  return [...node.text, ...attrs];
}

/** Every different string a sanitized page holds, so a person can read all of it before saving. */
export function stringsIn(root: PageNode): {
  wording: string[];
  values: string[];
  names: string[];
} {
  const [wording, values, names] = [new Set<string>(), new Set<string>(), new Set<string>()];
  for (const node of walk(root)) {
    names.add(node.tag);
    for (const text of wordingOf(node)) wording.add(text);
    for (const [name, value] of Object.entries(node.attrs)) {
      names.add(name);
      if (WORDING_ATTRS.includes(name)) continue;
      for (const word of value.split(' ')) if (word !== '') values.add(word);
    }
  }
  const sorted = (set: Set<string>) => [...set].sort();
  return { wording: sorted(wording), values: sorted(values), names: sorted(names) };
}

/** Everything about a page that could tell one kind of track from another. */
export function featuresOf(root: PageNode): ReadonlySet<string> {
  const features = new Set<string>();
  for (const node of walk(root)) {
    features.add(`element ${node.tag}`);
    for (const text of wordingOf(node)) features.add(`wording "${text}"`);
    for (const [name, value] of Object.entries(node.attrs)) {
      if (WORDING_ATTRS.includes(name)) continue;
      features.add(`attribute ${node.tag}[${name}]`);
      for (const word of value.split(' ')) {
        if (word !== '') features.add(`attribute ${node.tag}[${name}~=${word}]`);
      }
    }
  }
  return features;
}

export interface Comparison {
  /** In every automatic-only capture and in no capture without automatic subtitles. */
  candidates: string[];
  automatic: number;
  others: number;
  /** What still keeps this from meaning anything. */
  gaps: string[];
}

const WITHOUT_AUTOMATIC: readonly Scenario[] = ['manual-only', 'no-subtitles'];
/** Differences between single captures are mostly accidents. */
const MIN_EACH = 2;

/**
 * Looks for things that differ between captures the user says are automatic and ones they say are
 * not. The result is a list to look into. It never reaches the classifier: only an indicator that
 * was reviewed and recorded in `VERIFIED_INDICATORS` can.
 */
export function compare(bundles: readonly EvidenceBundle[]): Comparison {
  const unique = [...new Map(bundles.map((b) => [b.digest, b])).values()];
  const automatic = unique.filter((b) => b.declared.scenario === 'automatic-only');
  const others = unique.filter((b) => WITHOUT_AUTOMATIC.includes(b.declared.scenario));
  const manual = others.filter((b) => b.declared.scenario === 'manual-only');

  const gaps: string[] = [];
  if (automatic.length < MIN_EACH) gaps.push(`Needs ${MIN_EACH} "automatic only" captures.`);
  if (manual.length < MIN_EACH) gaps.push(`Needs ${MIN_EACH} "manual only" captures.`);
  const languages = new Set(automatic.map((b) => b.declared.uiLanguage.toLowerCase()));
  if (languages.size < 2) gaps.push('Needs a second interface language.');
  if (automatic.length === 0 || manual.length === 0) {
    return { candidates: [], automatic: automatic.length, others: others.length, gaps };
  }

  const [first = new Set<string>(), ...rest] = automatic.map((b) => featuresOf(b.page));
  const elsewhere = others.map((b) => featuresOf(b.page));
  const candidates = [...first]
    .filter((f) => rest.every((s) => s.has(f)) && !elsewhere.some((s) => s.has(f)))
    .sort();
  return { candidates, automatic: automatic.length, others: others.length, gaps };
}
