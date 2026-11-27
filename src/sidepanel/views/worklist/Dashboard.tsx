import { useMemo } from 'react';
import { checkWorklist, sessionHistory, summarize } from '@/core/worklist/dashboard';
import type { WorkItem } from '@/core/worklist/models';
import type { Session } from '@/core/worklist/session';
import { Badge, Card } from '@/sidepanel/components/ui';
import { formatCount, plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';

/** Where the work stands. Every number is the person's own record on real videos. */
export function Dashboard({
  items,
  sessions,
}: {
  items: readonly WorkItem[];
  sessions: readonly Session[];
}) {
  const bound = useAppStore((s) => s.status?.settings.worklistChannel ?? null);
  // Due looks depend on the day; a new render each time the list changes is often enough.
  const s = useMemo(() => summarize(items, new Date().toISOString()), [items]);
  const problems = useMemo(() => checkWorklist(items, sessions, bound), [items, sessions, bound]);
  const rows: [string, number][] = [
    ['Videos on the list', s.videos],
    ['Not inspected yet', s.notInspected],
    ['With subtitles', s.withSubtitles],
    ['Without subtitles', s.noSubtitles],
    ['Subtitle tracks noted', s.tracks],
    ['Tracks you removed and checked', s.removedChecked],
    ['Tracks still to remove', s.pendingTracks],
    ['Tried, still there', s.failed],
    ['Not sure', s.uncertain],
    ['Came back at a later look', s.reappeared],
    ['Set aside or marked for review', s.needsReview],
    ['Later looks due', s.looksDue],
    ['Still gone at a later look', s.stillGoneLater],
    ['Videos completed', s.videosCompleted],
    ['Videos that need a look', s.videosNeedingReview],
    ['Videos remaining', s.remainingVideos],
  ];

  return (
    <Card
      title={`${formatCount(s.videos - s.notInspected)} of ${plural(s.videos, 'video')} checked`}
      action={<Badge tone="violet">Recorded by you</Badge>}
    >
      <div className="flex flex-col gap-2 text-xs">
        <p className="font-semibold">{s.percentCompleted}% of videos completed</p>
        <progress
          aria-label="Videos completed"
          value={s.videosCompleted}
          max={Math.max(1, s.videos)}
          className="h-2 w-full accent-violet-500"
        />
        <p className="text-ink-mute">
          Real videos, as you recorded them. “Removed” means you removed it in Studio and checked
          after reloading; the extension verifies nothing itself. Demo simulations are never counted
          here.
        </p>
        <dl aria-label="Work summary" className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt>{label}</dt>
              <dd className="text-right tabular-nums">{formatCount(value)}</dd>
            </div>
          ))}
        </dl>
        {problems.length === 0 ? (
          <p className="text-ok">Data check: the records fit together.</p>
        ) : (
          <div role="alert" className="text-warn">
            <p className="font-semibold">Data check: records that do not fit together</p>
            <ul className="list-disc pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <p>Nothing was changed. Save a backup before doing anything else.</p>
          </div>
        )}
        {sessions.length > 0 && <SessionHistory items={items} sessions={sessions} />}
      </div>
    </Card>
  );
}

const STATE_LABEL: Record<Session['state'], string> = {
  active: 'active',
  paused: 'paused',
  cancelled: 'cancelled',
  finished: 'finished',
};

function SessionHistory({
  items,
  sessions,
}: {
  items: readonly WorkItem[];
  sessions: readonly Session[];
}) {
  const history = useMemo(() => sessionHistory(sessions, items), [sessions, items]);
  return (
    <details>
      <summary className="cursor-pointer font-medium">
        Session history ({plural(history.length, 'session')})
      </summary>
      <ul aria-label="Session history" className="mt-1.5 flex flex-col gap-1.5">
        {history.map((h) => (
          <li key={h.sessionId} className="rounded-lg bg-navy-800 p-2">
            <p className="font-medium">
              {h.kind === 'pilot' ? 'Pilot' : 'Batch'}, {h.createdAt.slice(0, 10)},{' '}
              {STATE_LABEL[h.state]}
            </p>
            <p className="text-ink-mute">
              {plural(h.tracks, 'track')} in {plural(h.videos, 'video')}: {formatCount(h.removed)}{' '}
              removed and checked, {formatCount(h.notRemoved)} not removed,{' '}
              {formatCount(h.uncertain)} not sure at the time, {formatCount(h.open)} not recorded.
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
