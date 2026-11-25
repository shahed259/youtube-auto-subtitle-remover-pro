import { DigestSchema, ScenarioSchema, type PageNode } from '@/core/studio/contract';
import { z } from '@/core/zod';
import { remaining, type Banned } from './private';
import {
  countNodes,
  EvidenceError,
  MAX_DEPTH,
  MAX_NODES,
  sanitizationProblems,
  type Sanitized,
} from './sanitize';
import { SENSITIVE_KINDS } from './sensitive';

/** 2: attribute words must look like words; IDs on the page and private words are banned. */
export const SANITIZER_VERSION = 2;
export const MAX_FILE_BYTES = 15_000_000;

const PageNodeSchema: z.ZodType<PageNode> = z.lazy(() =>
  z.strictObject({
    tag: z.string().max(61),
    attrs: z.record(z.string().max(61), z.string().max(2_000)),
    text: z.array(z.string().max(60)).max(2_000),
    children: z.array(PageNodeSchema).max(MAX_NODES),
  }),
);

const count = z.int().nonnegative();

/** What the user says the page shows. A claim, never a fact: only review can make it evidence. */
export const DeclarationSchema = z.strictObject({
  scenario: ScenarioSchema,
  uiLanguage: z
    .string()
    .max(35)
    .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/),
  capturedOn: z.iso.date(),
});
export type Declaration = z.infer<typeof DeclarationSchema>;

export const EvidenceBundleSchema = z.strictObject({
  schema: z.literal(1),
  kind: z.literal('studio-page-evidence'),
  status: z.literal('NOT VERIFIED'),
  sanitizer: z.literal(SANITIZER_VERSION),
  declared: DeclarationSchema,
  removed: z.strictObject({
    elements: count,
    values: count,
    texts: count,
    banned: count,
    sensitive: z.partialRecord(z.enum(SENSITIVE_KINDS), count),
  }),
  page: PageNodeSchema,
  /** SHA-256 of the declaration and the page, so a reviewed capture can be recognised exactly. */
  digest: DigestSchema,
});
export type EvidenceBundle = z.infer<typeof EvidenceBundleSchema>;

/** Same content, same text, whatever order the keys were written in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function digestOf(declared: Declaration, page: PageNode): Promise<string> {
  const bytes = new TextEncoder().encode(canonical({ declared, page }));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createBundle(
  sanitized: Sanitized,
  declared: Declaration,
  banned: Banned = [],
): Promise<EvidenceBundle> {
  const problems = sanitizationProblems(sanitized.root);
  // Checked on the result itself, so a mistake in the cleaning cannot pass unnoticed.
  if (problems.length > 0 || remaining(sanitized.root, banned) > 0) {
    throw new EvidenceError('The result was not clean, so it was not made.');
  }
  return EvidenceBundleSchema.parse({
    schema: 1,
    kind: 'studio-page-evidence',
    status: 'NOT VERIFIED',
    sanitizer: SANITIZER_VERSION,
    declared,
    removed: sanitized.removed,
    page: sanitized.root,
    digest: await digestOf(declared, sanitized.root),
  } satisfies EvidenceBundle);
}

/** Bracket depth without parsing, so a hostile file cannot exhaust the stack. */
function nestedTooDeeply(text: string, limit: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (char === '\\') i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{' || char === '[') {
      depth += 1;
      if (depth > limit) return true;
    } else if (char === '}' || char === ']') depth -= 1;
  }
  return false;
}

/** Reads an evidence file back in. It is refused if anything in it looks personal or was changed. */
export async function readBundle(text: string): Promise<EvidenceBundle> {
  if (text.length > MAX_FILE_BYTES) throw new EvidenceError('The file is too large.');
  if (nestedTooDeeply(text, MAX_DEPTH * 2 + 10)) {
    throw new EvidenceError('The file is nested too deeply to read safely.');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new EvidenceError('This is not a sanitized evidence file.');
  }
  const parsed = EvidenceBundleSchema.safeParse(raw);
  if (!parsed.success) throw new EvidenceError('This is not a sanitized evidence file.');
  const bundle = parsed.data;
  if (countNodes(bundle.page) > MAX_NODES) throw new EvidenceError('The file is too large.');
  const problems = sanitizationProblems(bundle.page);
  if (problems.length > 0) {
    throw new EvidenceError(`The file is not fully sanitized: ${problems.slice(0, 3).join('; ')}.`);
  }
  if ((await digestOf(bundle.declared, bundle.page)) !== bundle.digest) {
    throw new EvidenceError('The file was changed after it was made. Make it again.');
  }
  return bundle;
}

export const bundleFileName = ({ declared, digest }: EvidenceBundle): string =>
  `studio-evidence_${declared.scenario}_${declared.uiLanguage}_${digest.slice(0, 8)}.json`;
