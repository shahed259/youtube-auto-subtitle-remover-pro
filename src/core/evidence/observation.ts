import { answerFor, type VideoAnswer } from '@/core/classification/caption-status';
import { isKnownLanguage } from '@/core/classification/classify';
import type { CaptionObservation } from '@/core/classification/evidence';
import { DigestSchema } from '@/core/studio/contract';
import { z } from '@/core/zod';
import { digestOf } from './digest';
import { CollectItemSchema, GUIDE, type CollectItem } from './guide';
import { isBanned, type Banned } from './private';
import { EvidenceError, keepable, MAX_KEPT_LENGTH, tidy } from './sanitize';

/** How the person knows what a track is. The last two are not knowledge of their own. */
export const BasisSchema = z.enum([
  'never-uploaded',
  'uploaded',
  'told',
  'studio-wording',
  'not-sure',
]);
export type Basis = z.infer<typeof BasisSchema>;
const INDEPENDENT: readonly Basis[] = ['never-uploaded', 'uploaded', 'told'];

export const KnownKindSchema = z.enum(['automatic', 'manual', 'unknown']);
export type KnownKind = z.infer<typeof KnownKindSchema>;

const languageCode = z
  .string()
  .max(35)
  .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/);
const wording = z.string().max(MAX_KEPT_LENGTH);

/** No position and no ID: neither may be used to tell what a track is. */
export const ReportedTrackSchema = z.strictObject({
  language: languageCode,
  kind: KnownKindSchema,
  basis: BasisSchema,
  wording,
});
export type ReportedTrack = z.infer<typeof ReportedTrackSchema>;

export const AnswerSchema = z.enum(['yes', 'no', 'not-sure']);
export const IdentityAnswersSchema = z.strictObject({
  addressShowsId: AnswerSchema,
  pageShowsSameId: AnswerSchema,
  menuShowsChannel: AnswerSchema,
});
export type IdentityAnswers = z.infer<typeof IdentityAnswersSchema>;

export const RoleSchema = z.enum(['editor', 'editor-limited', 'other']);

export const ObservationSchema = z.strictObject({
  schema: z.literal(2),
  kind: z.literal('studio-observation'),
  status: z.literal('USER-REPORTED, NOT VERIFIED'),
  item: CollectItemSchema,
  /** Which example of this item, so that two records of one video are not counted as two. */
  sample: z.int().min(1).max(9),
  uiLanguage: languageCode,
  observedOn: z.iso.date(),
  role: RoleSchema,
  tracks: z.array(ReportedTrackSchema).max(12),
  /** Wording shown for the video as a whole. */
  pageWording: wording,
  identity: IdentityAnswersSchema.nullable(),
  /** SHA-256 of the cleaned picture, so a reviewer can tell which one belongs to this. */
  picture: DigestSchema.nullable(),
  confirmed: z.strictObject({
    permitted: z.literal(true),
    publicOnly: z.literal(true),
    nothingChanged: z.literal(true),
  }),
  digest: DigestSchema,
});
/** Records made by 0.7.0 stay readable. They are never made any more. */
const FirstObservationSchema = ObservationSchema.extend({
  schema: z.literal(1),
  confirmed: z.strictObject({
    ownerAgreed: z.literal(true),
    publicOnly: z.literal(true),
    nothingChanged: z.literal(true),
  }),
});
export type Observation =
  z.infer<typeof ObservationSchema> | z.infer<typeof FirstObservationSchema>;
export type ObservationDraft = Omit<
  z.infer<typeof ObservationSchema>,
  'schema' | 'kind' | 'status' | 'digest'
>;
type Described = Omit<ObservationDraft, 'confirmed'>;

export const MAX_RECORD_BYTES = 50_000;

function wordingProblem(text: string, banned: Banned): string | null {
  if (text === '') return null;
  if (isBanned(text, banned)) return 'Some wording contains one of your private words.';
  if (text !== tidy(text) || !keepable(text)) {
    return 'Some wording looks private (a link, ID, number, email or handle) or is too long.';
  }
  return null;
}

function fitProblem(draft: Described): string | null {
  const { item, tracks, identity, pageWording, picture } = draft;
  const only = (kind: KnownKind) => tracks.length > 0 && tracks.every((t) => t.kind === kind);
  const tags = (kind: KnownKind) =>
    new Set(tracks.filter((t) => t.kind === kind).map((t) => t.language.toLowerCase()));
  switch (item) {
    case 'automatic-only':
      return only('automatic') ? null : 'Every row must be one you know is automatic.';
    case 'manual-only':
      return only('manual') ? null : 'Every row must be one you know was uploaded.';
    case 'several-languages':
      return new Set(tracks.map((t) => t.language.toLowerCase())).size >= 2
        ? null
        : 'Add at least two languages.';
    case 'both-same-language': {
      const uploaded = tags('manual');
      return [...tags('automatic')].some((tag) => uploaded.has(tag))
        ? null
        : 'Add an automatic and an uploaded track in the same language.';
    }
    case 'no-subtitles':
      return tracks.length === 0 ? null : 'A video with no captions has no rows.';
    case 'processing':
      return pageWording !== '' || picture !== null || tracks.some((t) => t.wording !== '')
        ? null
        : 'Write the wording that says it is processing, or add a cleaned screenshot.';
    case 'caption-actions':
      return tracks.some((t) => t.kind === 'automatic') && tracks.every((t) => t.wording !== '')
        ? null
        : 'Add the automatic track, and write the menu entries for every row.';
    case 'channel-identity':
      if (tracks.length > 0) return 'Subtitle rows do not belong to the channel.';
      return identity ? null : 'Answer the questions about the channel.';
  }
}

/** Every reason a record may not be made. Empty means it says one thing, and nothing private. */
export function draftProblems(draft: Described, banned: Banned = []): string[] {
  const problems = new Set<string>();
  if (!languageCode.safeParse(draft.uiLanguage).success) {
    problems.add('Use a language code for Studio, for example en or bn.');
  }
  if (!z.iso.date().safeParse(draft.observedOn).success) problems.add('Check the date.');
  const fit = fitProblem(draft);
  if (fit) problems.add(fit);
  if (draft.item !== 'channel-identity' && draft.identity) {
    problems.add('The channel questions belong to their own record.');
  }
  for (const track of draft.tracks) {
    if (!languageCode.safeParse(track.language).success || !isKnownLanguage(track.language)) {
      problems.add('Use a language code for every row, for example en or bn.');
    } else if (isBanned(track.language, banned)) {
      problems.add('Some wording contains one of your private words.');
    }
    const about = wordingProblem(track.wording, banned);
    if (about) problems.add(about);
    const contradicts =
      (track.basis === 'never-uploaded' && track.kind !== 'automatic') ||
      (track.basis === 'uploaded' && track.kind !== 'manual');
    if (contradicts) problems.add('How you know does not fit what you say a track is.');
  }
  const about = wordingProblem(draft.pageWording, banned);
  if (about) problems.add(about);
  return [...problems];
}

/** Whether the person knows what every track is from something other than the page itself. */
export const isIndependent = ({ tracks }: Pick<Observation, 'tracks'>): boolean =>
  tracks.every((t) => t.kind !== 'unknown' && INDEPENDENT.includes(t.basis));

const contentOf = ({ digest: _digest, ...content }: Observation) => content;

export async function createObservation(
  draft: ObservationDraft,
  banned: Banned = [],
): Promise<Observation> {
  const [problem] = draftProblems(draft, banned);
  if (problem) throw new EvidenceError(problem);
  const content = {
    schema: 2,
    kind: 'studio-observation',
    status: 'USER-REPORTED, NOT VERIFIED',
    ...draft,
  } as const;
  return ObservationSchema.parse({ ...content, digest: await digestOf(content) });
}

/** Reads a record back in. Refused if it was changed, or if anything in it looks private. */
export async function readObservation(text: string): Promise<Observation> {
  const refuse = () => new EvidenceError('This is not a record made here.');
  if (text.length > MAX_RECORD_BYTES) throw refuse();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw refuse();
  }
  const parsed = z.union([ObservationSchema, FirstObservationSchema]).safeParse(raw);
  if (!parsed.success) throw refuse();
  const [problem] = draftProblems(parsed.data);
  if (problem) throw new EvidenceError(problem);
  if ((await digestOf(contentOf(parsed.data))) !== parsed.data.digest) {
    throw new EvidenceError('The record was changed after it was made. Make it again.');
  }
  return parsed.data;
}

export const observationFileName = ({ item, sample, uiLanguage, digest }: Observation): string =>
  `studio-record_${item}_${sample}_${uiLanguage}_${digest.slice(0, 8)}.json`;

export interface ItemProgress {
  item: CollectItem;
  needed: number;
  /** Different examples whose tracks the person knows independently of the page. */
  usable: number;
  recorded: number;
  withPicture: number;
}

export function progressOf(records: readonly Observation[]): ItemProgress[] {
  return CollectItemSchema.options.map((item) => {
    const own = records.filter((record) => record.item === item);
    const samples = (list: readonly Observation[]) => new Set(list.map((r) => r.sample)).size;
    return {
      item,
      needed: GUIDE[item].needed,
      usable: samples(own.filter(isIndependent)),
      recorded: samples(own),
      withPicture: samples(own.filter((record) => record.picture !== null)),
    };
  });
}

/**
 * What the classifier makes of a record: what a person saw is not a documented track kind, so every
 * track stays UNKNOWN, and an empty page is not proof of no captions.
 */
export function classificationOf(record: Observation): VideoAnswer | null {
  if (record.item === 'channel-identity') return null;
  const videoId = `record:${record.digest.slice(0, 8)}`;
  return answerFor({
    origin: 'person',
    source: 'live',
    videoId,
    complete: true,
    tracks: record.tracks.map((track, index): CaptionObservation => ({
      trackRef: `${videoId}:${index}`,
      videoId,
      source: 'live',
      observedAt: `${record.observedOn}T00:00:00.000Z`,
      languageTag: track.language,
      label: track.wording,
      trackKind: null,
      isAutoSynced: null,
      status: null,
      studioMarker: null,
    })),
  });
}
