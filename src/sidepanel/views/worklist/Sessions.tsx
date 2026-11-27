import { useEffect, useMemo, useState } from 'react';
import type { TrackKind, WorkItem } from '@/core/worklist/models';
import {
  BATCH_SIZES,
  DEFAULT_BATCH_SIZE,
  openTargets,
  planSession,
  type Session,
  type SessionFilter,
} from '@/core/worklist/session';
import { planCsv } from '@/core/worklist/report';
import { Choice, FIELD, Tick } from '@/sidepanel/components/diagnostics/evidence-ui';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { saveFile } from '@/sidepanel/download';
import { formatCount, plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';
import { CONSEQUENCES, KIND } from './labels';

/** Shows a channel ID without spelling it out, so a screenshot does not give it away. */
const masked = (id: string) => `${id.slice(0, 4)}…${id.slice(-2)}`;

export function ChannelCard({ hasOpenSession }: { hasOpenSession: boolean }) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const bound = useAppStore((s) => s.status?.settings.worklistChannel ?? null);
  const inFront = useAppStore((s) => s.connection?.address?.channelId ?? null);

  return (
    <Card
      title="Channel"
      action={<Badge tone={bound ? 'violet' : 'warn'}>{bound ? 'Tied' : 'Not tied'}</Badge>}
    >
      <div className="flex flex-col gap-2 text-xs">
        <p className="text-ink-mute">
          {bound
            ? `The list is tied to channel ${masked(bound)}, from a page you had open. An address is a hint, not proof.`
            : 'Open a page of your channel in Studio (Dashboard, for example), then tie the list to it. Removal sessions need this.'}
        </p>
        {bound && inFront && inFront !== bound && (
          <p className="text-danger">
            The Studio page in front belongs to another channel. Nothing can be recorded for it.
          </p>
        )}
        {inFront && inFront !== bound && (
          <Button
            className="self-start"
            disabled={pending !== null || hasOpenSession}
            onClick={() =>
              void run({ type: 'worklist.bindChannel' }, 'The list is tied to this channel.')
            }
          >
            Tie the list to the channel in front
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Progress of the open session, and the way to stop it. */
export function SessionCard({
  session,
  items,
  onShow,
}: {
  session: Session;
  items: readonly WorkItem[];
  onShow: (videoId: string) => void;
}) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const inFront = useAppStore((s) => s.connection?.address?.channelId ?? null);
  const open = useMemo(() => openTargets(session, items), [session, items]);
  const done = session.targets.length - open.length;
  const next = open[0];
  const wrongChannel = inFront !== null && inFront !== session.channelId;
  const { sessionId } = session;

  // Seeing another channel's page pauses the work at once. Resuming is always the person's choice.
  useEffect(() => {
    if (wrongChannel && session.state === 'active') {
      void run({ type: 'worklist.pauseSession', sessionId }, 'Paused: another channel is open.');
    }
  }, [wrongChannel, session.state, sessionId, run]);

  return (
    <Card
      title={session.kind === 'pilot' ? 'Pilot: one track' : 'Removal session'}
      action={<Badge tone={session.state === 'active' ? 'violet' : 'warn'}>{session.state}</Badge>}
    >
      <div className="flex flex-col gap-2 text-xs">
        <p>
          {formatCount(done)} of {plural(session.targets.length, 'track')} recorded, in{' '}
          {plural(session.scope.videos, 'video')}. You remove each one in Studio; the extension
          records what you checked.
        </p>
        <progress
          aria-label="Tracks recorded"
          value={done}
          max={session.targets.length}
          className="h-2 w-full accent-violet-500"
        />
        {next && (
          <Button className="self-start" onClick={() => onShow(next.videoId)}>
            Show the next video
          </Button>
        )}
        <div className="flex flex-wrap gap-2">
          {session.state === 'active' ? (
            <Button
              disabled={pending !== null}
              onClick={() => void run({ type: 'worklist.pauseSession', sessionId }, 'Paused.')}
            >
              Pause
            </Button>
          ) : (
            <Button
              disabled={pending !== null || wrongChannel}
              onClick={() => void run({ type: 'worklist.resumeSession', sessionId }, 'Resumed.')}
            >
              Resume
            </Button>
          )}
          <Button
            tone="danger"
            disabled={pending !== null}
            onClick={() =>
              void run(
                { type: 'worklist.cancelSession', sessionId },
                'Cancelled. Everything recorded stays.',
              )
            }
          >
            Cancel session
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** What the person approves: the exact counts, every consequence, and the number typed back. */
export function Approval({
  kind,
  filter,
  items,
  onDone,
}: {
  kind: 'pilot' | 'batch';
  filter: SessionFilter;
  items: readonly WorkItem[];
  onDone?: () => void;
}) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const stopped = useAppStore((s) => s.status?.settings.emergencyStop ?? true);
  const plan = useMemo(() => planSession(items, filter), [items, filter]);
  const { scope } = plan;
  // Consent belongs to one exact scope. Any change to it, or a refusal, asks for it again.
  const [consent, setConsent] = useState({
    digest: '',
    allowed: false,
    understood: false,
    typed: '',
  });
  const own =
    consent.digest === scope.digest
      ? consent
      : { ...consent, allowed: false, understood: false, typed: '' };
  const { allowed, understood, typed } = own;
  const change = (patch: Partial<typeof consent>) =>
    setConsent({ ...own, ...patch, digest: scope.digest });
  const ready =
    allowed && understood && typed.trim() === String(scope.tracks) && scope.tracks > 0 && !stopped;

  const start = async () => {
    const started = await run(
      { type: 'worklist.startSession', kind, filter, expected: scope },
      'Approved. Remove each track in Studio yourself, then record it here.',
    );
    setConsent({ digest: '', allowed: false, understood: false, typed: '' });
    if (started) onDone?.();
  };

  return (
    <section
      aria-label="Scope to approve"
      className="flex flex-col gap-2 rounded-lg border border-violet-500/40 p-2.5 text-xs"
    >
      <h3 className="font-semibold">Scope</h3>
      <p>
        {plural(scope.tracks, 'track')} in {plural(scope.videos, 'video')}:{' '}
        {(Object.keys(KIND) as TrackKind[])
          .map((k) => `${formatCount(scope.kinds[k])} ${KIND[k].toLowerCase()}`)
          .join(', ')}
        .
      </p>
      {scope.withoutBackup > 0 && (
        <p className="text-warn">{plural(scope.withoutBackup, 'track')} without a noted backup.</p>
      )}
      <p className="font-semibold">What it means</p>
      <ul className="list-disc pl-4">
        {CONSEQUENCES.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <Tick checked={allowed} onChange={(on) => change({ allowed: on })}>
        I am allowed to remove subtitles on this channel, and Studio offers me Delete.
      </Tick>
      <Tick checked={understood} onChange={(on) => change({ understood: on })}>
        I understand the consequences above.
      </Tick>
      <label className="flex items-center justify-between gap-2">
        Type the number of tracks to confirm
        <input
          value={typed}
          inputMode="numeric"
          onChange={(event) => change({ typed: event.target.value })}
          className={`${FIELD} w-20`}
        />
      </label>
      {stopped && <p className="text-warn">The emergency stop is engaged.</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => saveFile('work-list_plan.csv', planCsv(plan.targets, items), 'csv')}>
          Save this scope as CSV
        </Button>
        <Button tone="primary" disabled={!ready || pending !== null} onClick={() => void start()}>
          {kind === 'pilot' ? 'Approve the pilot' : 'Approve and start'}
        </Button>
      </div>
    </section>
  );
}

/** Choose what a batch covers. Every kind is included unless left out on purpose. */
export function BatchPlanner({ items }: { items: readonly WorkItem[] }) {
  const languages = useMemo(() => {
    const all = new Set<string>();
    for (const item of items) for (const t of item.review?.tracks ?? []) all.add(t.language);
    return [...all].sort();
  }, [items]);
  const [skipLanguages, setSkipLanguages] = useState<readonly string[]>([]);
  const [skipKinds, setSkipKinds] = useState<readonly TrackKind[]>([]);
  const [backedUpOnly, setBackedUpOnly] = useState(false);
  const [size, setSize] = useState<(typeof BATCH_SIZES)[number]>(DEFAULT_BATCH_SIZE);
  const [approving, setApproving] = useState(false);
  const filter = useMemo<SessionFilter>(
    () => ({
      languages:
        skipLanguages.length === 0 ? null : languages.filter((l) => !skipLanguages.includes(l)),
      kinds:
        skipKinds.length === 0
          ? null
          : (Object.keys(KIND) as TrackKind[]).filter((k) => !skipKinds.includes(k)),
      backedUpOnly,
      only: null,
      videoLimit: size,
    }),
    [languages, skipLanguages, skipKinds, backedUpOnly, size],
  );
  const plan = useMemo(() => planSession(items, filter), [items, filter]);
  const toggle = <T,>(list: readonly T[], value: T, on: boolean) =>
    on ? list.filter((v) => v !== value) : [...list, value];

  return (
    <Card title="Plan a removal session">
      <div className="flex flex-col gap-2.5 text-xs">
        <p className="text-ink-mute">
          A dry run: nothing happens until you approve, and then only what you do yourself in
          Studio.
        </p>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 font-medium">Kinds</legend>
          {(Object.keys(KIND) as TrackKind[]).map((k) => (
            <Tick
              key={k}
              checked={!skipKinds.includes(k)}
              onChange={(on) => setSkipKinds(toggle(skipKinds, k, on))}
            >
              {KIND[k]}
            </Tick>
          ))}
        </fieldset>
        {languages.length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-medium">Languages</legend>
            {languages.map((l) => (
              <Tick
                key={l}
                checked={!skipLanguages.includes(l)}
                onChange={(on) => setSkipLanguages(toggle(skipLanguages, l, on))}
              >
                {l}
              </Tick>
            ))}
          </fieldset>
        )}
        <Tick checked={backedUpOnly} onChange={setBackedUpOnly}>
          Only tracks with a backup
        </Tick>
        <Choice
          label="Videos in this batch, at most"
          value={String(size)}
          options={SIZE_OPTIONS}
          onChange={(value) => setSize(Number(value) as (typeof BATCH_SIZES)[number])}
        />
        <p>
          {plural(plan.scope.tracks, 'track')} in {plural(plan.scope.videos, 'video')}. Left out:{' '}
          {formatCount(plan.left.filtered)} by your choice, {formatCount(plan.left.uncertain)} not
          sure yet, {formatCount(plan.left.removed)} already removed,{' '}
          {formatCount(plan.left.unlisted)} in videos whose tracks are not listed,{' '}
          {formatCount(plan.left.aside)} set aside for review.
        </p>
        {plan.left.later > 0 && (
          <p className="text-ink-mute">
            {plural(plan.left.later, 'more track')} fit your choice and wait for a later batch.
          </p>
        )}
        {approving ? (
          <Approval kind="batch" filter={filter} items={items} onDone={() => setApproving(false)} />
        ) : (
          <Button
            className="self-start"
            disabled={plan.scope.tracks === 0}
            onClick={() => setApproving(true)}
          >
            Review this scope
          </Button>
        )}
      </div>
    </Card>
  );
}

const SIZE_OPTIONS = Object.fromEntries(
  BATCH_SIZES.map((size) => [
    String(size),
    `${size} videos${size === DEFAULT_BATCH_SIZE ? ' (usual)' : ''}`,
  ]),
);
