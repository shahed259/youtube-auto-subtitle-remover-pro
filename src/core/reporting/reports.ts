import { RULES_VERSION } from '@/core/classification/classify';
import { REASON_TEXT, type ReasonCode } from '@/core/classification/evidence';
import { GUIDANCE } from '@/core/domain/item-error';
import type { Channel, Source, Video } from '@/core/domain/models';
import type { CaptionTrack, Job, JobItem, Operation } from '@/core/queue/models';
import { guidanceFor } from '@/core/queue/guidance';
import { progressOf } from '@/core/queue/policy';
import { toCsv, type Cell } from './csv';

/** Everything a report may use, read from storage at one moment. */
export interface ReportData {
  channel: Channel;
  videos: Video[];
  tracks: CaptionTrack[];
  jobs: Job[];
  items: JobItem[];
  operations: Operation[];
}

export const REPORT_KINDS = [
  'audit',
  'tracks',
  'failed',
  'review',
  'simulation',
  'history',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_INFO: Record<ReportKind, { title: string; text: string }> = {
  audit: { title: 'Audit report', text: 'One row per video, with its outcome and track counts.' },
  tracks: { title: 'Subtitle tracks', text: 'One row per track, with the evidence behind it.' },
  failed: { title: 'Failed videos', text: 'Videos that could not be inspected, and what to do.' },
  review: { title: 'Review queue', text: 'Unidentified tracks a person needs to look at.' },
  simulation: { title: 'Simulated removals', text: 'Every track a simulation considered.' },
  history: { title: 'Operation history', text: 'Every recorded step of every job, in order.' },
};

type Row = Record<string, Cell>;

export interface Report {
  kind: ReportKind;
  source: Source;
  title: string;
  notice: string;
  generatedAt: string;
  appVersion: string;
  rulesVersion: number;
  channel: { id: string; title: string };
  summary: Record<string, Cell>;
  columns: string[];
  rows: Row[];
}

export const SOURCE_LABEL: Record<Source, string> = { mock: 'DEMO', live: 'LIVE' };

/** The codes that force a review; `kind-*` codes only say what was reported. */
export function reviewReasons(reasons: readonly ReasonCode[]): ReasonCode[] {
  const blocking = reasons.filter(
    (r) => r !== 'kind-asr' && r !== 'kind-standard' && r !== 'kind-forced',
  );
  return blocking.length > 0 ? blocking : [...reasons];
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function outcomeOf(video: Video): string {
  return video.auditError ? 'inspection-failed' : video.captionAudit;
}

const COLUMNS: Record<ReportKind, string[]> = {
  audit: [
    'data_source',
    'video_id',
    'title',
    'visibility',
    'published_at',
    'outcome',
    'automatic_tracks',
    'manual_tracks',
    'unknown_tracks',
    'inspected_at',
    'error_code',
  ],
  tracks: [
    'data_source',
    'video_id',
    'track_ref',
    'language',
    'label',
    'verdict',
    'eligible',
    'reasons',
    'track_kind',
    'auto_synced',
    'status',
    'studio_marker',
    'rules_version',
    'classified_at',
    'simulated_removal_at',
  ],
  failed: [
    'data_source',
    'video_id',
    'title',
    'error_code',
    'error',
    'attempts',
    'last_tried_at',
    'retry_outlook',
    'what_to_do',
  ],
  review: [
    'data_source',
    'video_id',
    'title',
    'track_ref',
    'language',
    'label',
    'reason_codes',
    'reasons',
    'classified_at',
  ],
  simulation: [
    'data_source',
    'job_id',
    'job_state',
    'video_id',
    'track_ref',
    'result',
    'verified',
    'write_started_at',
    'settled_at',
    'error_code',
    'error',
    'what_to_do',
  ],
  history: ['data_source', 'id', 'at', 'job_id', 'event', 'video_id', 'track_ref', 'detail'],
};

/** Plain words for the outcome. Only a verified removal may be called removed. */
const RESULT: Record<JobItem['state'], string> = {
  pending: 'not-started',
  'in-flight': 'in-progress',
  'retry-wait': 'waiting-to-retry',
  done: 'simulated-removal-verified',
  failed: 'not-removed',
  skipped: 'left-alone',
  uncertain: 'uncertain',
  cancelled: 'cancelled',
};

function resultOf(item: JobItem): string {
  return item.error?.code === 'ACKNOWLEDGED' ? 'outcome-unknown' : RESULT[item.state];
}

function tally(values: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

function build(kind: ReportKind, data: ReportData): Pick<Report, 'summary' | 'rows'> {
  const { channel, videos, tracks } = data;
  const data_source = SOURCE_LABEL[channel.source];
  const titles = new Map(videos.map((v) => [v.videoId, v.title]));
  const trackOrder = (a: CaptionTrack, b: CaptionTrack) =>
    byText(a.videoId, b.videoId) || byText(a.trackRef, b.trackRef);

  switch (kind) {
    case 'audit':
      return {
        summary: {
          videos: videos.length,
          ...tally(videos.map((v) => `outcome_${outcomeOf(v)}`)),
          ...tally(tracks.map((t) => `tracks_${t.verdict}`)),
        },
        rows: [...videos]
          .sort((a, b) => byText(b.publishedAt, a.publishedAt))
          .map((v) => ({
            data_source,
            video_id: v.videoId,
            title: v.title,
            visibility: v.visibility,
            published_at: v.publishedAt,
            outcome: outcomeOf(v),
            automatic_tracks: v.trackCounts.asr,
            manual_tracks: v.trackCounts.manual,
            unknown_tracks: v.trackCounts.unknown,
            inspected_at: v.auditedAt,
            error_code: v.auditError?.code ?? null,
          })),
      };
    case 'tracks':
      return {
        summary: { tracks: tracks.length, ...tally(tracks.map((t) => `verdict_${t.verdict}`)) },
        rows: [...tracks].sort(trackOrder).map((t) => ({
          data_source,
          video_id: t.videoId,
          track_ref: t.trackRef,
          language: t.evidence.languageTag,
          label: t.evidence.label,
          verdict: t.verdict,
          eligible: t.eligible,
          reasons: t.reasons.join(' '),
          track_kind: t.evidence.trackKind,
          auto_synced: t.evidence.isAutoSynced,
          status: t.evidence.status,
          studio_marker: t.evidence.studioMarker,
          rules_version: t.rulesVersion,
          classified_at: t.classifiedAt,
          simulated_removal_at: t.simulatedRemovalAt,
        })),
      };
    case 'failed': {
      const failed = videos.flatMap((v) => (v.auditError ? [{ v, e: v.auditError }] : []));
      return {
        summary: {
          failed_videos: failed.length,
          ...tally(failed.map(({ e }) => `code_${e.code}`)),
        },
        rows: failed
          .sort((a, b) => byText(a.v.videoId, b.v.videoId))
          .map(({ v, e }) => ({
            data_source,
            video_id: v.videoId,
            title: v.title,
            error_code: e.code,
            error: e.message,
            attempts: e.attempts,
            last_tried_at: e.at,
            retry_outlook: GUIDANCE[e.code].retry,
            what_to_do: GUIDANCE[e.code].action,
          })),
      };
    }
    case 'review': {
      const unknown = tracks.filter((t) => t.verdict === 'UNKNOWN').sort(trackOrder);
      return {
        summary: {
          review_videos: new Set(unknown.map((t) => t.videoId)).size,
          unknown_tracks: unknown.length,
          ...tally(unknown.flatMap((t) => reviewReasons(t.reasons).map((r) => `reason_${r}`))),
        },
        rows: unknown.map((t) => ({
          data_source,
          video_id: t.videoId,
          title: titles.get(t.videoId) ?? null,
          track_ref: t.trackRef,
          language: t.evidence.languageTag,
          label: t.evidence.label,
          reason_codes: reviewReasons(t.reasons).join(' '),
          reasons: reviewReasons(t.reasons)
            .map((r) => REASON_TEXT[r])
            .join(' '),
          classified_at: t.classifiedAt,
        })),
      };
    }
    case 'simulation': {
      const jobs = new Map(
        data.jobs.filter((j) => j.kind === 'removal-simulation').map((j) => [j.jobId, j]),
      );
      const items = data.items.flatMap((item) => {
        const job = jobs.get(item.jobId);
        return job ? [{ item, job }] : [];
      });
      return {
        summary: {
          simulations: jobs.size,
          tracks_considered: items.length,
          ...tally(items.map(({ item }) => `result_${resultOf(item)}`)),
        },
        rows: items
          .sort((a, b) => byText(a.job.createdAt, b.job.createdAt) || a.item.seq - b.item.seq)
          .map(({ item, job }) => ({
            data_source,
            job_id: job.jobId,
            job_state: job.state,
            video_id: item.videoId,
            track_ref: item.targetRef,
            result: resultOf(item),
            verified: item.state === 'done',
            write_started_at: item.writeStartedAt,
            settled_at: item.updatedAt,
            error_code: item.error?.code ?? null,
            error: item.error?.message ?? null,
            what_to_do: guidanceFor(job.kind, item)?.action ?? null,
          })),
      };
    }
    case 'history':
      return {
        summary: {
          operations: data.operations.length,
          jobs: data.jobs.length,
          unfinished_items: data.jobs.reduce(
            (total, job) => total + job.total - progressOf(job).settled,
            0,
          ),
        },
        rows: [...data.operations]
          .sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
          .map((o) => ({
            data_source: SOURCE_LABEL[o.source],
            id: o.id ?? null,
            at: o.at,
            job_id: o.jobId,
            event: o.event,
            video_id: o.videoId,
            track_ref: o.trackRef,
            detail: JSON.stringify(o.detail),
          })),
      };
  }
}

export function createReport(
  kind: ReportKind,
  data: ReportData,
  meta: { generatedAt: string; appVersion: string },
): Report {
  const { channel } = data;
  return {
    kind,
    source: channel.source,
    title: REPORT_INFO[kind].title,
    notice:
      channel.source === 'mock'
        ? 'Demo data. These videos are invented; nothing here describes a real channel.'
        : 'Real channel data. This build cannot change YouTube.',
    ...meta,
    rulesVersion: RULES_VERSION,
    channel: { id: channel.channelId, title: channel.title },
    columns: COLUMNS[kind],
    ...build(kind, data),
  };
}

export type ReportFormat = 'csv' | 'json';

export function serializeReport(report: Report, format: ReportFormat): string {
  if (format === 'json') return `${JSON.stringify({ schema: 1, ...report }, null, 2)}\n`;
  return toCsv(
    report.columns,
    report.rows.map((row) => report.columns.map((column) => row[column] ?? null)),
  );
}

/** Safe on Windows and macOS. Demo files say so in their name. */
export function reportFileName(report: Report, format: ReportFormat): string {
  const stamp = report.generatedAt.replace(/\.\d+Z$/, 'Z').replaceAll(':', '-');
  return `${SOURCE_LABEL[report.source]}_${report.kind}_${stamp}.${format}`;
}
