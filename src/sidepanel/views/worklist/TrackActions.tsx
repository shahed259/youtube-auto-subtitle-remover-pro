import { useState } from 'react';
import { dueCheckpoint, type RecheckResult, type TrackNote } from '@/core/worklist/models';
import { Choice, Tick } from '@/sidepanel/components/diagnostics/evidence-ui';
import { Button } from '@/sidepanel/components/ui';
import { useAppStore } from '@/sidepanel/store/app-store';
import { BACKUP, EVENT, LATER_LOOK, STUDIO_STEPS, trackName, trackStatus } from './labels';

const CHECKS = {
  absent: 'After pressing F5, this track is no longer listed.',
  othersUnchanged: 'Every other track of this video is listed as before.',
  videoUnchanged: 'The title, thumbnail and visibility look as before.',
} as const;
type Checks = Record<keyof typeof CHECKS, boolean>;
const NONE: Checks = { absent: false, othersUnchanged: false, videoUnchanged: false };

function CheckList({ checks, onChange }: { checks: Checks; onChange: (c: Checks) => void }) {
  return (
    <>
      {(Object.keys(CHECKS) as (keyof Checks)[]).map((key) => (
        <Tick
          key={key}
          checked={checks[key]}
          onChange={(checked) => onChange({ ...checks, [key]: checked })}
        >
          {CHECKS[key]}
        </Tick>
      ))}
    </>
  );
}

export function BackupChoice({ videoId, track }: { videoId: string; track: TrackNote }) {
  const run = useAppStore((s) => s.run);
  return (
    <Choice
      label="Backup"
      value={track.backup ?? 'unset'}
      options={BACKUP}
      onChange={(value) => {
        if (value !== 'unset') {
          void run(
            { type: 'worklist.setBackup', videoId, n: track.n, backup: value },
            'Backup noted.',
          );
        }
      }}
    />
  );
}

/** One approved track: what to do in Studio, then what the person saw. Nothing is done for them. */
export function RemoveTrack({
  sessionId,
  videoId,
  track,
  isOpen,
}: {
  sessionId: string;
  videoId: string;
  track: TrackNote;
  isOpen: boolean;
}) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const [checks, setChecks] = useState(NONE);
  const all = checks.absent && checks.othersUnchanged && checks.videoUnchanged;
  const record = (outcome: 'removed' | 'not-removed' | 'uncertain') =>
    void run(
      { type: 'worklist.recordRemoval', sessionId, videoId, n: track.n, outcome, ...checks },
      outcome === 'removed' ? 'Recorded as removed, checked by you.' : 'Recorded.',
    );

  return (
    <section
      aria-label={trackName(track)}
      className="flex flex-col gap-2 rounded-lg border border-violet-500/40 p-2.5"
    >
      <h3 className="font-semibold">{trackName(track)}</h3>
      <BackupChoice videoId={videoId} track={track} />
      {(track.backup === null || track.backup === 'none') && (
        <p className="text-warn">No backup is noted. Once removed, it cannot be put back.</p>
      )}
      <p>
        <span className="font-semibold">1. You do it:</span> {STUDIO_STEPS}
      </p>
      <p>
        <span className="font-semibold">2. Press F5, then check:</span>
      </p>
      <CheckList checks={checks} onChange={setChecks} />
      {!isOpen && <p className="text-warn">Open this video in Studio, in the tab in front.</p>}
      <div className="flex flex-wrap gap-2">
        <SetAside videoId={videoId} track={track} disabled={!isOpen || pending !== null} />
        <Button
          tone="primary"
          disabled={!all || !isOpen || pending !== null}
          onClick={() => record('removed')}
        >
          Removed and checked
        </Button>
        <Button disabled={!isOpen || pending !== null} onClick={() => record('not-removed')}>
          Not removed
        </Button>
        <Button disabled={!isOpen || pending !== null} onClick={() => record('uncertain')}>
          Not sure
        </Button>
      </div>
    </section>
  );
}

/** A track that has a record already: settle an uncertain one, or look again later. */
export function TrackRecord({
  videoId,
  track,
  isOpen,
}: {
  videoId: string;
  track: TrackNote;
  isOpen: boolean;
}) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const [checks, setChecks] = useState(NONE);
  const outcome = track.removal?.outcome;
  const busy = !isOpen || pending !== null;
  const due = dueCheckpoint(track, new Date().toISOString());

  return (
    <li className="flex flex-col gap-1.5 rounded-lg bg-navy-800 p-2.5">
      <p className="font-medium">{trackName(track)}</p>
      <p className="text-ink-mute">{trackStatus(track)}</p>
      {track.removal === null && <BackupChoice videoId={videoId} track={track} />}
      {outcome === 'uncertain' && (
        <>
          <p>Look again: press F5 on the Subtitles page, then tick what is true.</p>
          <CheckList checks={checks} onChange={setChecks} />
          <Button
            className="self-start"
            disabled={busy}
            onClick={() =>
              void run(
                { type: 'worklist.resolve', videoId, n: track.n, ...checks },
                'Look recorded.',
              )
            }
          >
            Record this look
          </Button>
        </>
      )}
      {outcome === 'removed' && (
        <div className="flex flex-col gap-1.5">
          <p className={due ? 'text-warn' : 'text-ink-mute'}>
            {due
              ? `Later look due: ${due.label.toLowerCase()}. Press F5 on the Subtitles page and look.`
              : 'Later look: when you look again, press F5 first.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(LATER_LOOK) as RecheckResult[]).map((result) => (
              <Button
                key={result}
                disabled={busy}
                onClick={() =>
                  void run(
                    { type: 'worklist.recheck', videoId, n: track.n, result },
                    `Recorded: ${LATER_LOOK[result].toLowerCase()}.`,
                  )
                }
              >
                {LATER_LOOK[result]}
              </Button>
            ))}
          </div>
        </div>
      )}
      {outcome !== 'removed' && outcome !== 'uncertain' && (
        <SetAside videoId={videoId} track={track} disabled={busy} />
      )}
      {(track.history ?? []).length > 0 && (
        <details>
          <summary className="cursor-pointer text-ink-mute">
            History ({track.history?.length ?? 0})
          </summary>
          <ol aria-label={`History of track ${track.n}`} className="mt-1 list-decimal pl-4">
            {(track.history ?? []).map((e, i) => (
              <li key={i}>
                {e.at.slice(0, 16).replace('T', ' ')}: {EVENT[e.what]}
                {e.checkpoint && e.checkpoint !== 'other' ? ` (${e.checkpoint})` : ''}
              </li>
            ))}
          </ol>
        </details>
      )}
    </li>
  );
}

/** Takes a track out of every plan until the person puts it back. Nothing on YouTube changes. */
function SetAside({
  videoId,
  track,
  disabled,
}: {
  videoId: string;
  track: TrackNote;
  disabled: boolean;
}) {
  const run = useAppStore((s) => s.run);
  const aside = track.aside === true;
  return (
    <Button
      disabled={disabled}
      onClick={() =>
        void run(
          { type: 'worklist.setAside', videoId, n: track.n, aside: !aside },
          aside ? 'Back in the plan.' : 'Set aside for a closer look.',
        )
      }
    >
      {aside ? 'Put back in the plan' : 'Set aside for review'}
    </Button>
  );
}
