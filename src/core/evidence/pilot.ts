import type { Scenario } from '@/core/studio/contract';
import { SANITIZER_VERSION } from './bundle';
import type { Sanitized } from './sanitize';

export const PILOT_PROBLEMS = [
  'too-large',
  'too-deep',
  'too-many-elements',
  'too-many-ids',
  'empty',
  'unreadable',
] as const;
export type PilotProblem = (typeof PILOT_PROBLEMS)[number];

/** Measured on the saved page before anything is refused, so a failure can be understood. */
export interface PageFacts {
  kilobytes: number;
  elements: number;
  depth: number;
  customElementTypes: number;
  /** Parts Chrome saved as closed templates. What is inside them is not read. */
  closedParts: number;
  frames: number;
}

export interface PilotInput {
  appVersion: string;
  build: string;
  scenario: Scenario | null;
  uiLanguage: string | null;
  facts: PageFacts | null;
  problem: PilotProblem | null;
  result: Sanitized | null;
  /** Only how many. The words and IDs themselves never enter a report. */
  privateWords: { given: number; onPage: number; left: number };
  ids: { found: number; left: number };
}

/** Numbers about one attempt, and nothing from the page. Safe to share. */
export function pilotReport({ result, ...input }: PilotInput) {
  return {
    schema: 1,
    kind: 'evidence-pilot',
    sanitizer: SANITIZER_VERSION,
    ...input,
    kept: result && { elements: result.nodes },
    removed: result && {
      elements: result.removed.elements,
      values: result.removed.values,
      texts: result.removed.texts,
      banned: result.removed.banned,
      sensitive: result.removed.sensitive,
    },
  };
}
