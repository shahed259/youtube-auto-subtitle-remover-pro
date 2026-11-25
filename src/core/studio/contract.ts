import { z } from '@/core/zod';

/**
 * What a future Studio page reader must look like. Nothing here reads a page: it fixes the rules an
 * adapter has to satisfy before it can exist. See docs/STUDIO_EVIDENCE.md.
 */
export const ADAPTER_CONTRACT_VERSION = 1;

/** Page types the project needs. Recognising one takes a verified adapter, never a guess. */
export const StudioPageTypeSchema = z.enum(['subtitles-list', 'video-subtitles']);
export type StudioPageType = z.infer<typeof StudioPageTypeSchema>;

export const DigestSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const ScenarioSchema = z.enum([
  'subtitles-list',
  'automatic-only',
  'manual-only',
  'both-same-language',
  'several-languages',
  'no-subtitles',
  'processing',
  'channel-identity',
  'caption-actions',
]);
export type Scenario = z.infer<typeof ScenarioSchema>;

/** One reviewed, sanitized capture. Entries are added by code review only. */
export const VerifiedEvidenceSchema = z.strictObject({
  digest: DigestSchema,
  scenario: ScenarioSchema,
  uiLanguage: z.string().min(2).max(35),
  capturedOn: z.iso.date(),
  reviewedOn: z.iso.date(),
});
export type VerifiedEvidence = z.infer<typeof VerifiedEvidenceSchema>;

/** A rule for finding something on a page, and the evidence that shows it is right. */
const CitedRuleSchema = z.strictObject({
  purpose: z.string().min(3).max(100),
  rule: z.string().min(1).max(300),
  evidence: z.array(DigestSchema).min(1),
});

export const AdapterManifestSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{2,40}$/),
  /** Bumped whenever a rule changes; an adapter is never edited in place. */
  version: z.int().positive(),
  contract: z.literal(ADAPTER_CONTRACT_VERSION),
  pageType: StudioPageTypeSchema,
  /** The address section this page type uses, as seen in the cited evidence. */
  section: z.string().regex(/^[a-z-]{1,40}$/),
  subject: z.enum(['channel', 'video']),
  evidence: z.array(DigestSchema).min(1),
  rules: z.array(CitedRuleSchema).min(1),
});
export type AdapterManifest = z.infer<typeof AdapterManifestSchema>;

/**
 * Plain, frozen data. Adapters are handed this and never a live page, so an adapter has nothing to
 * click, change or submit.
 */
export interface PageNode {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  /** Text right inside this element that was kept on purpose. */
  readonly text: readonly string[];
  readonly children: readonly PageNode[];
}

export interface SeenTrack {
  trackRef: string;
  languageTag: string | null;
  label: string;
  marker: 'automatic' | 'creator' | null;
}

export type AdapterOutcome =
  { kind: 'unsupported'; reason: string } | { kind: 'tracks'; tracks: readonly SeenTrack[] };

/** A versioned reader for one page type. No implementation exists in this build. */
export interface StudioDomAdapter {
  readonly manifest: AdapterManifest;
  parse: (page: PageNode) => AdapterOutcome;
}

const REQUIRED: Record<StudioPageType, readonly Scenario[]> = {
  'subtitles-list': ['subtitles-list'],
  'video-subtitles': [
    'automatic-only',
    'manual-only',
    'both-same-language',
    'several-languages',
    'no-subtitles',
    'processing',
  ],
};
/** One interface language cannot show that a rule does not depend on wording. */
const MIN_UI_LANGUAGES = 2;

/** Every reason a manifest may not be used. Empty means it is fully backed by evidence. */
export function manifestProblems(
  raw: unknown,
  registry: readonly VerifiedEvidence[],
): readonly string[] {
  const parsed = AdapterManifestSchema.safeParse(raw);
  if (!parsed.success) return ['The manifest does not follow the contract.'];
  const manifest = parsed.data;
  const known = new Map(registry.map((entry) => [entry.digest, entry]));
  const problems: string[] = [];

  const cited = new Set([...manifest.evidence, ...manifest.rules.flatMap((r) => r.evidence)]);
  for (const digest of cited) {
    if (!known.has(digest)) problems.push(`Cites evidence that is not verified: ${digest}.`);
  }
  for (const rule of manifest.rules) {
    if (rule.evidence.some((digest) => !manifest.evidence.includes(digest))) {
      problems.push(`Rule "${rule.purpose}" cites evidence the manifest does not list.`);
    }
  }
  const backing = manifest.evidence.flatMap((digest) => known.get(digest) ?? []);
  for (const scenario of REQUIRED[manifest.pageType]) {
    if (!backing.some((e) => e.scenario === scenario))
      problems.push(`No evidence of: ${scenario}.`);
  }
  const languages = new Set(backing.map((e) => e.uiLanguage.toLowerCase().split('-')[0]));
  if (languages.size < MIN_UI_LANGUAGES) {
    problems.push(`Needs evidence in ${MIN_UI_LANGUAGES} interface languages.`);
  }
  return problems;
}
