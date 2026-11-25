import type { StudioContext } from '@/core/domain/studio-context';
import {
  manifestProblems,
  type Scenario,
  type StudioDomAdapter,
  type StudioPageType,
  type VerifiedEvidence,
} from './contract';

/** Reviewed captures of real Studio pages. Empty: none has been provided yet. */
export const VERIFIED_EVIDENCE: readonly VerifiedEvidence[] = [];

/** Readers for Studio pages. Empty: none may be written without verified evidence. */
export const STUDIO_ADAPTERS: readonly StudioDomAdapter[] = [];

export interface VerifiedIndicator {
  marker: 'automatic' | 'creator';
  /** A feature exactly as `featuresOf` reports it. */
  feature: string;
  evidence: readonly string[];
}

/** What shows that a track is automatic. Empty: no evidence has established any. */
export const VERIFIED_INDICATORS: readonly VerifiedIndicator[] = [];

export interface StudioRegistry {
  evidence: readonly VerifiedEvidence[];
  adapters: readonly StudioDomAdapter[];
  indicators: readonly VerifiedIndicator[];
}

export const STUDIO_REGISTRY: StudioRegistry = {
  evidence: VERIFIED_EVIDENCE,
  adapters: STUDIO_ADAPTERS,
  indicators: VERIFIED_INDICATORS,
};

/**
 * What the features of one track say about who made it. Only indicators backed by verified evidence
 * count; none, or ones that disagree, give `null`, which the classifier treats as unknown.
 */
export function markerFrom(
  features: ReadonlySet<string>,
  { indicators, evidence }: Pick<StudioRegistry, 'indicators' | 'evidence'> = STUDIO_REGISTRY,
): 'automatic' | 'creator' | null {
  const verified = new Set(evidence.map((entry) => entry.digest));
  const matches = indicators.filter(
    (indicator) =>
      features.has(indicator.feature) &&
      indicator.evidence.length > 0 &&
      indicator.evidence.every((digest) => verified.has(digest)),
  );
  const markers = new Set(matches.map((indicator) => indicator.marker));
  const [marker] = markers;
  return markers.size === 1 && marker ? marker : null;
}

/** What the address alone shows. It says what a page is about, never what it contains. */
export type AddressKind = 'channel' | 'video' | 'other';

/** Describes the address. Says nothing about what YouTube shows there. */
export const ADDRESS_KIND: Record<AddressKind, string> = {
  channel: 'Address of a channel page',
  video: 'Address of a video page',
  other: 'Address with no channel or video ID',
};

export function addressKindOf(context: Pick<StudioContext, 'channelId' | 'videoId'>): AddressKind {
  return context.channelId ? 'channel' : context.videoId ? 'video' : 'other';
}

/** The address with its ID left out, so it can be shown and shared. Null if it names nothing. */
export function routeOf(
  context: Pick<StudioContext, 'channelId' | 'videoId' | 'section'>,
): string | null {
  const kind = addressKindOf(context);
  return kind === 'other' ? null : `/${kind}/…${context.section ? `/${context.section}` : ''}`;
}

export interface StudioPage {
  addressKind: AddressKind;
  section: string | null;
  /** Null unless exactly one verified adapter recognises the address. */
  pageType: StudioPageType | null;
  adapter: StudioDomAdapter | null;
  /** Why there is no adapter. */
  problem: 'no-adapter' | 'ambiguous' | null;
}

export function describePage(
  context: Pick<StudioContext, 'channelId' | 'videoId' | 'section'>,
  registry: Pick<StudioRegistry, 'adapters' | 'evidence'> = STUDIO_REGISTRY,
): StudioPage {
  const addressKind = addressKindOf(context);
  const usable = registry.adapters.filter(
    ({ manifest }) =>
      manifest.subject === addressKind &&
      manifest.section === context.section &&
      manifestProblems(manifest, registry.evidence).length === 0,
  );
  // Newest version of each adapter; two different adapters for one page is a defect, not a choice.
  const ids = new Set(usable.map(({ manifest }) => manifest.id));
  const adapter =
    ids.size === 1
      ? usable.reduce((a, b) => (b.manifest.version > a.manifest.version ? b : a))
      : null;
  return {
    addressKind,
    section: context.section,
    pageType: adapter?.manifest.pageType ?? null,
    adapter,
    problem: adapter ? null : ids.size > 1 ? 'ambiguous' : 'no-adapter',
  };
}

export const missingScenarios = (
  evidence: readonly VerifiedEvidence[],
  wanted: readonly Scenario[],
): Scenario[] => wanted.filter((scenario) => !evidence.some((e) => e.scenario === scenario));
