import { countStates, FindingSchema, type Finding, type WorkItem, type WorkState } from './models';

export interface WorkPilot {
  schema: 1;
  kind: 'work-list-pilot';
  appVersion: string;
  build: string;
  listed: number;
  noted: number;
  /** Between the first and the last note. Null with fewer than two. */
  minutes: number | null;
  states: Record<WorkState, number>;
  findings: Record<Finding, number>;
  classifiedAs: 'UNKNOWN';
}

/** Numbers about a trial, and nothing that names a video. Safe to share. */
export function workPilot(
  items: readonly WorkItem[],
  { appVersion, build }: Pick<WorkPilot, 'appVersion' | 'build'>,
): WorkPilot {
  const reviews = items.flatMap((item) => item.review ?? []);
  const times = reviews.map((review) => Date.parse(review.checkedAt));
  const findings = Object.fromEntries(
    FindingSchema.options.map((finding) => [
      finding,
      reviews.filter((review) => review.finding === finding).length,
    ]),
  ) as Record<Finding, number>;
  return {
    schema: 1,
    kind: 'work-list-pilot',
    appVersion,
    build,
    listed: items.length,
    noted: reviews.length,
    minutes:
      times.length < 2
        ? null
        : Math.round(
            times.reduce((a, b) => Math.max(a, b), 0) / 6_000 -
              times.reduce((a, b) => Math.min(a, b), Infinity) / 6_000,
          ) / 10,
    states: countStates(items),
    findings,
    classifiedAs: 'UNKNOWN',
  };
}
