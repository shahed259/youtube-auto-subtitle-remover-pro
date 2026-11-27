import { useVirtualizer } from '@tanstack/react-virtual';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { Basis } from '@/core/evidence/observation';
import {
  dueCheckpoint,
  HAS_SUBTITLES,
  hasRecords,
  LanguageCodeSchema,
  MAX_TRACKS,
  MAX_WORK_ITEMS,
  nextToCheck,
  trackOpen,
  WorkReviewSchema,
  workStateOf,
  type Backup,
  type Finding,
  type TrackKind,
  type WorkItem,
  type WorkState,
} from '@/core/worklist/models';
import {
  inspectTable,
  MAX_LIST_BYTES,
  MAX_REJECTS_SHOWN,
  parseTable,
  videosInColumn,
} from '@/core/worklist/parse';
import { workPilot } from '@/core/worklist/pilot';
import {
  backupOf,
  MAX_BACKUP_BYTES,
  readBackup,
  reportJson,
  tracksCsv,
  workCsv,
} from '@/core/worklist/report';
import { openTargets, pilotPassed, type Session } from '@/core/worklist/session';
import {
  Choice,
  Exact,
  FIELD,
  FILE,
  Review,
  Row,
  Tick,
} from '@/sidepanel/components/diagnostics/evidence-ui';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { saveFile } from '@/sidepanel/download';
import { formatCount, plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';
import { Dashboard } from './worklist/Dashboard';
import { BACKUP, KIND, STATE, trackName } from './worklist/labels';
import { Approval, BatchPlanner, ChannelCard, SessionCard } from './worklist/Sessions';
import { RemoveTrack, TrackRecord } from './worklist/TrackActions';

const FINDING: Record<Finding, string> = {
  'automatic-only': 'Automatic only',
  'manual-only': 'Uploaded or created only',
  both: 'Both kinds',
  none: 'No subtitles',
  processing: 'Still processing',
  unclear: 'I cannot tell',
};
const BASIS: Record<Basis, string> = {
  'not-sure': 'I am not sure',
  'never-uploaded': 'Nobody ever uploaded any',
  uploaded: 'I or a colleague uploaded them',
  told: 'Someone in charge told me',
  'studio-wording': 'Only because Studio says so',
};

export function WorkList() {
  const items = useLiveQuery(() => reads.worklist.list());
  const sessions = useLiveQuery(() => reads.worklist.sessions());
  const setView = useAppStore((s) => s.setView);
  const [chosen, setChosen] = useState<string | null>(null);
  const openId = useAppStore((s) => s.connection?.address?.videoId ?? null);
  // The last video that was open stays shown, so going to a channel page to approve loses nothing.
  const [lastOpen, setLastOpen] = useState<string | null>(null);
  if (openId !== null && openId !== lastOpen) setLastOpen(openId);

  if (!items || !sessions) return <p className="p-3.5 text-ink-mute">Loading…</p>;
  const find = (id: string | null) => items.find((item) => item.videoId === id);
  const session = sessions.find((s) => s.state === 'active' || s.state === 'paused') ?? null;
  const passed = pilotPassed(sessions, items);
  // What the user picked, or else the video they have open, or else the next one.
  const current = find(chosen) ?? find(openId) ?? find(lastOpen) ?? nextToCheck(items, null);

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <div>
        <Button onClick={() => setView('overview')}>Back to overview</Button>
        <h2 className="mt-2 text-base font-semibold">Work list</h2>
        <p className="mt-1 text-ink-mute">
          For removing every subtitle track by hand. You open each video and remove tracks in Studio
          yourself; the extension keeps your place and records what you checked. It reads only the
          tab’s address and removes nothing.
        </p>
      </div>
      {items.length > 0 && <Dashboard items={items} sessions={sessions} />}
      <ChannelCard hasOpenSession={session !== null} />
      {session && <SessionCard session={session} items={items} onShow={setChosen} />}
      {current && (
        <CurrentVideo
          key={`${current.videoId} ${current.review?.checkedAt ?? ''}`}
          item={current}
          position={items.indexOf(current) + 1}
          total={items.length}
          openId={openId}
          session={session}
          pilotPassed={passed}
          items={items}
          onDone={() => setChosen(nextToCheck(items, current.videoId)?.videoId ?? null)}
          onShowOpen={openId !== current.videoId && find(openId) ? () => setChosen(openId) : null}
          onSkip={() => setChosen(nextToCheck(items, current.videoId)?.videoId ?? null)}
        />
      )}
      {!session && passed && <BatchPlanner items={items} />}
      {openId !== null && !find(openId) && <AddOpenVideo />}
      <AddVideos items={items} />
      {items.length > 0 && (
        <>
          <AllVideos items={items} currentId={current?.videoId ?? null} onPick={setChosen} />
          <KeepSafe items={items} sessions={sessions} />
        </>
      )}
      <Restore />
    </div>
  );
}

interface Draft {
  language: string;
  kind: TrackKind;
  label: string;
  backup: Backup | null;
}
const NEW_TRACK: Draft = { language: '', kind: 'unknown', label: '', backup: null };

function CurrentVideo({
  item,
  position,
  total,
  openId,
  session,
  pilotPassed: passed,
  items,
  onDone,
  onShowOpen,
  onSkip,
}: {
  item: WorkItem;
  position: number;
  total: number;
  openId: string | null;
  session: Session | null;
  pilotPassed: boolean;
  items: readonly WorkItem[];
  onDone: () => void;
  onShowOpen: (() => void) | null;
  onSkip: () => void;
}) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const section = useAppStore((s) => s.status?.settings.videoSection ?? null);
  const [finding, setFinding] = useState<Finding | null>(item.review?.finding ?? null);
  const [basis, setBasis] = useState<Basis>(item.review?.basis ?? 'not-sure');
  const [drafts, setDrafts] = useState<readonly Draft[]>(
    item.review?.tracks?.map(({ language, kind, label, backup }) => ({
      language,
      kind,
      label,
      backup,
    })) ??
      item.review?.languages.map((language) => ({ ...NEW_TRACK, language })) ??
      [],
  );
  const [pilotTrack, setPilotTrack] = useState<number | null>(null);

  const { videoId } = item;
  const isOpen = openId === videoId;
  const tracks = item.review?.tracks ?? [];
  // A note with records, or with a track set aside, is shown track by track and no longer edited.
  const recorded = hasRecords(item) || tracks.some((t) => t.aside === true);
  const hasSubtitles = finding !== null && HAS_SUBTITLES.includes(finding);
  const shaped = (hasSubtitles ? drafts : []).map((d, i) => ({
    n: i + 1,
    language: d.language.trim(),
    kind: d.kind,
    label: d.label.trim(),
    backup: d.backup,
  }));
  const badCodes = shaped.some((t) => !LanguageCodeSchema.safeParse(t.language).success);
  const check =
    finding === null
      ? null
      : WorkReviewSchema.safeParse({
          finding,
          basis,
          languages: shaped.map((t) => t.language),
          checkedAt: '2026-01-01T00:00:00.000Z',
          tracks: shaped.map((t) => ({ ...t, removal: null, recheck: null })),
        });
  const needsTracks = hasSubtitles && shaped.length === 0;
  const fits = check?.success === true && !needsTracks && !badCodes;
  const sessionTargets = session
    ? openTargets(session, items).filter((t) => t.videoId === videoId)
    : [];
  const pilotOptions = tracks.filter(trackOpen);

  const save = async () => {
    if (!finding) return;
    const saved = await run(
      {
        type: 'worklist.review',
        videoId,
        finding,
        basis,
        languages: shaped.map((t) => t.language),
        tracks: shaped,
      },
      'Noted. Nothing on YouTube changed.',
    );
    if (saved) onDone();
  };
  const edit = (index: number, change: Partial<Draft>) =>
    setDrafts(drafts.map((d, i) => (i === index ? { ...d, ...change } : d)));

  return (
    <Card
      title={`Video ${formatCount(position)} of ${formatCount(total)}`}
      action={<Badge tone={STATE[workStateOf(item)].tone}>{STATE[workStateOf(item)].label}</Badge>}
    >
      <div className="flex flex-col gap-2.5 text-xs">
        <p className="break-all text-ink-mute">{videoId}</p>
        <div className="flex flex-wrap gap-2">
          {section ? (
            <a
              href={`https://studio.youtube.com/video/${videoId}/${section}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-8 items-center rounded-lg bg-navy-700 px-3 py-1.5 font-semibold text-ink hover:bg-navy-600"
            >
              Open in Studio
            </a>
          ) : (
            <p>
              Open this video’s Subtitles page in Studio by hand once, then click “Use the page in
              front”. After that there is a link for each video.
            </p>
          )}
          {openId !== null && (
            <Button
              disabled={pending !== null}
              onClick={() =>
                void run({ type: 'worklist.useOpenPage' }, 'Links now open this kind of page.')
              }
            >
              Use the page in front
            </Button>
          )}
          {onShowOpen && <Button onClick={onShowOpen}>Show the open video</Button>}
          <Button onClick={onSkip}>Skip for now</Button>
        </div>
        <p className={isOpen ? 'text-ok' : 'text-warn'}>
          {isOpen
            ? 'This video is open in Studio.'
            : openId === null
              ? 'Open this video in Studio, in the tab in front, to note what you see.'
              : 'Another video is open in Studio, so nothing can be noted here.'}
        </p>
        <details>
          <summary className="cursor-pointer text-ink-mute">How to work through a video</summary>
          <ol aria-label="Steps for each video" className="mt-1 list-decimal pl-4">
            {WORKFLOW.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </details>

        {session?.state === 'active' &&
          sessionTargets.map(({ n }) => {
            const track = tracks.find((t) => t.n === n);
            return (
              track && (
                <RemoveTrack
                  key={n}
                  sessionId={session.sessionId}
                  videoId={videoId}
                  track={track}
                  isOpen={isOpen}
                />
              )
            );
          })}

        {recorded ? (
          <ul aria-label="Tracks of this video" className="flex flex-col gap-1.5">
            {tracks.map((track) => (
              <TrackRecord key={track.n} videoId={videoId} track={track} isOpen={isOpen} />
            ))}
          </ul>
        ) : (
          <fieldset disabled={!isOpen} className="flex min-w-0 flex-col gap-2 disabled:opacity-60">
            <legend className="mb-1 font-medium">What do you see?</legend>
            {(Object.keys(FINDING) as Finding[]).map((option) => (
              <label key={option} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="finding"
                  className="size-4 accent-violet-500"
                  checked={finding === option}
                  onChange={() => setFinding(option)}
                />
                {FINDING[option]}
              </label>
            ))}
            <Choice
              label="Kind known how? (for reports)"
              value={basis}
              options={BASIS}
              onChange={setBasis}
            />
            {hasSubtitles &&
              drafts.map((draft, index) => (
                <fieldset
                  key={index}
                  className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-navy-800 p-2.5"
                >
                  <legend className="sr-only">Track {index + 1}</legend>
                  <p className="font-medium">Track {index + 1}</p>
                  <Row label="Language code">
                    <input
                      value={draft.language}
                      onChange={(event) => edit(index, { language: event.target.value })}
                      className={`${FIELD} w-24`}
                    />
                  </Row>
                  <Choice
                    label="Kind"
                    value={draft.kind}
                    options={KIND}
                    onChange={(kind) => edit(index, { kind })}
                  />
                  <label>
                    Name as Studio shows it, if two look alike
                    <input
                      value={draft.label}
                      maxLength={60}
                      autoComplete="off"
                      onChange={(event) => edit(index, { label: event.target.value })}
                      className={`${FIELD} mt-1 w-full`}
                    />
                  </label>
                  <Choice
                    label="Backup"
                    value={draft.backup ?? 'unset'}
                    options={BACKUP}
                    onChange={(value) => edit(index, { backup: value === 'unset' ? null : value })}
                  />
                  <Button
                    className="self-start"
                    aria-label={`Remove track ${index + 1} from the note`}
                    onClick={() => setDrafts(drafts.filter((_, i) => i !== index))}
                  >
                    Take out of the note
                  </Button>
                </fieldset>
              ))}
            {hasSubtitles && drafts.length < MAX_TRACKS && (
              <Button className="self-start" onClick={() => setDrafts([...drafts, NEW_TRACK])}>
                Add a track
              </Button>
            )}
            {needsTracks && <p className="text-warn">List every track the video has.</p>}
            {badCodes && <p className="text-warn">Use language codes, for example en or bn.</p>}
            {check && !check.success && !badCodes && (
              <p className="text-warn">
                {check.error.issues[0]?.message ?? 'Something does not fit.'}
              </p>
            )}
            <Button
              tone="primary"
              className="self-start"
              disabled={!fits || pending !== null}
              onClick={() => void save()}
            >
              Save and next
            </Button>
          </fieldset>
        )}

        {!session && !passed && pilotOptions.length > 0 && (
          <section aria-label="Pilot" className="flex flex-col gap-2">
            <p className="font-medium">Pilot: remove one track of this video by hand, once</p>
            <p className="text-ink-mute">
              Larger sessions open only after one track was removed and checked this way.
            </p>
            {pilotOptions.map((track) => (
              <Tick
                key={track.n}
                checked={pilotTrack === track.n}
                onChange={(on) => setPilotTrack(on ? track.n : null)}
              >
                {trackName(track)}
              </Tick>
            ))}
            {pilotTrack !== null && (
              <Approval
                kind="pilot"
                items={items}
                filter={{
                  languages: null,
                  kinds: null,
                  backedUpOnly: false,
                  only: [{ videoId, n: pilotTrack }],
                }}
              />
            )}
          </section>
        )}

        {!recorded &&
          (item.review ? (
            <Button
              className="self-start"
              disabled={pending !== null}
              onClick={() => void run({ type: 'worklist.undo', videoId }, 'Note taken back.')}
            >
              Take this note back
            </Button>
          ) : (
            <Button
              className="self-start"
              disabled={pending !== null}
              onClick={() =>
                void run(
                  { type: 'worklist.remove', videoId },
                  'Taken off the list. Not on YouTube.',
                )
              }
            >
              Take off the list
            </Button>
          ))}
      </div>
    </Card>
  );
}

function AddOpenVideo() {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  return (
    <Card title="The video open in Studio is not on the list">
      <Button
        disabled={pending !== null}
        onClick={() => void run({ type: 'worklist.addOpenVideo' }, 'Added to the work list.')}
      >
        Add it
      </Button>
    </Card>
  );
}

function AddVideos({ items }: { items: readonly WorkItem[] }) {
  const run = useAppStore((s) => s.run);
  const notify = useAppStore((s) => s.notify);
  const pending = useAppStore((s) => s.pending);
  const [text, setText] = useState('');
  const [column, setColumn] = useState<number | null>(null);
  const [compared, setCompared] = useState(false);

  const rows = useMemo(() => parseTable(text), [text]);
  const { columns, uneven } = useMemo(() => inspectTable(rows), [rows]);
  const usable = columns.filter(({ videos }) => videos > 0);
  // A list with one column leaves nothing to choose. Otherwise the person does.
  const picked = columns.length === 1 ? usable[0] : usable.find(({ index }) => index === column);
  const found = useMemo(() => (picked ? videosInColumn(rows, picked.index) : null), [rows, picked]);
  const listed = useMemo(() => new Set(items.map((item) => item.videoId)), [items]);
  const fresh = found ? found.ids.filter((id) => !listed.has(id)).length : 0;
  const tooMany = items.length + fresh > MAX_WORK_ITEMS;

  const replace = (next: string) => {
    setText(next);
    setColumn(null);
    setCompared(false);
  };
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > MAX_LIST_BYTES)
      notify({ tone: 'error', text: 'The file is too large (5 MB).' });
    else replace(await file.text());
    input.value = '';
  };
  const add = async () => {
    if (!found) return;
    const added = await run(
      { type: 'worklist.add', videoIds: found.ids },
      'Added. Videos already listed are unchanged.',
    );
    if (added) replace('');
  };

  return (
    <details
      open={items.length === 0}
      className="rounded-xl border border-navy-700/70 bg-navy-850 p-3.5"
    >
      <summary className="cursor-pointer text-[13px] font-semibold">Add videos</summary>
      <div className="mt-2.5 flex flex-col gap-2.5 text-xs">
        <p className="text-ink-mute">
          Use any list of your own that holds video IDs or links. Not every Studio export does, so
          every column is checked and you choose. The file stays on this device.
        </p>
        <label>
          <span className="mb-1 block font-medium">List (.csv, .txt)</span>
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain"
            onChange={(event) => void choose(event)}
            className={FILE}
          />
        </label>
        <label>
          <span className="mb-1 block font-medium">Or paste it</span>
          <textarea
            rows={3}
            value={text.length > 20_000 ? '' : text}
            placeholder={text.length > 20_000 ? 'A file is loaded.' : ''}
            spellCheck={false}
            onChange={(event) => replace(event.target.value)}
            className="w-full rounded-lg border border-navy-600 bg-navy-800 p-2"
          />
        </label>
        {columns.length > 0 && (
          <fieldset className="min-w-0 rounded-lg bg-navy-800 p-2.5">
            <legend className="sr-only">Columns in this list</legend>
            <p className="mb-1 font-medium">
              {plural(rows.length, 'row')}, {plural(columns.length, 'column')}
            </p>
            <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
              {columns.slice(0, MAX_COLUMNS_SHOWN).map(({ index, name, videos, other }) => (
                <li key={index}>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="column"
                      className="size-4 shrink-0 accent-violet-500"
                      disabled={videos === 0}
                      checked={picked?.index === index}
                      onChange={() => {
                        setColumn(index);
                        setCompared(false);
                      }}
                    />
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <span className="text-ink-mute tabular-nums">
                      {plural(videos, 'video')}, {formatCount(other)} other
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {columns.length > MAX_COLUMNS_SHOWN && (
              <p className="mt-1 text-warn">
                Only the first {MAX_COLUMNS_SHOWN} columns are shown.
              </p>
            )}
            {usable.length === 0 && (
              <p className="mt-1 text-warn">
                No column holds video IDs or links, so this list cannot be used.
              </p>
            )}
            {usable.length > 0 && !picked && (
              <p className="mt-1 text-warn">Choose the column that holds your videos.</p>
            )}
            {uneven > 0 && (
              <p className="mt-1 text-warn">
                {plural(uneven, 'row')} with another number of cells than the first. Check the file.
              </p>
            )}
          </fieldset>
        )}
        {found && (
          <>
            <p>
              {plural(found.ids.length, 'video')} found, {formatCount(found.repeated)} repeated,{' '}
              {formatCount(found.ids.length - fresh)} already on the list,{' '}
              {formatCount(found.ignored)} other cells left out.
            </p>
            {found.malformed > 0 && (
              <div role="alert" className="text-warn">
                <p>
                  {plural(found.malformed, 'cell')} look like a broken video ID or link and will not
                  be added. Fix them in the file and choose it again, or add them later.
                </p>
                <ul aria-label="Rejected cells" className="list-disc pl-4 break-all">
                  {found.rejects.map(({ row, value }) => (
                    <li key={row}>
                      Row {row}: {value}
                    </li>
                  ))}
                </ul>
                {found.malformed > MAX_REJECTS_SHOWN && (
                  <p>Only the first {MAX_REJECTS_SHOWN} are shown.</p>
                )}
              </div>
            )}
            {found.ids.length === 500 && (
              <p className="text-warn">
                Exactly 500: Studio reports end there, so it may be cut off. Export another period.
              </p>
            )}
            {tooMany && <p className="text-warn">The list can hold 10,000 videos at most.</p>}
            <Tick checked={compared} onChange={setCompared}>
              I compared <span className="font-semibold break-all">{found.ids[0]}</span> with the
              address of one of my videos. It is a real video of this channel.
            </Tick>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => replace('')}>Discard</Button>
              <Button
                tone="primary"
                disabled={!compared || tooMany || fresh === 0 || pending !== null}
                onClick={() => void add()}
              >
                Add {plural(fresh, 'video')}
              </Button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}

const MAX_COLUMNS_SHOWN = 40;

const ROW_HEIGHT = 40;

function AllVideos({
  items,
  currentId,
  onPick,
}: {
  items: readonly WorkItem[];
  currentId: string | null;
  onPick: (videoId: string) => void;
}) {
  const [state, setState] = useState<WorkState | 'all' | 'looks-due'>('all');
  const [search, setSearch] = useState('');
  const shown = useMemo(() => {
    const now = new Date().toISOString();
    const text = search.trim();
    return items.filter(
      (item) =>
        (text === '' || item.videoId.includes(text)) &&
        (state === 'all' ||
          (state === 'looks-due'
            ? (item.review?.tracks ?? []).some((t) => dueCheckpoint(t, now) !== null)
            : workStateOf(item) === state)),
    );
  }, [items, state, search]);
  const scroller = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- documented TanStack Virtual usage
  const virtual = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });
  const options = Object.fromEntries([
    ['all', 'All'],
    ...(Object.keys(STATE) as WorkState[]).map((key) => [key, STATE[key].label]),
    ['looks-due', 'Later look due'],
  ]) as Record<WorkState | 'all' | 'looks-due', string>;

  return (
    <Card title="All videos on the list">
      <Choice label="Show" value={state} options={options} onChange={setState} />
      <label className="mt-2 flex items-center justify-between gap-2 text-xs">
        Find a video ID
        <input
          type="search"
          value={search}
          maxLength={11}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setSearch(event.target.value)}
          className={`${FIELD} w-36`}
        />
      </label>
      <p className="my-2 text-xs text-ink-mute">{plural(shown.length, 'video')}</p>
      <div
        ref={scroller}
        tabIndex={0}
        role="region"
        aria-label="Work list videos"
        className="max-h-64 overflow-y-auto"
      >
        <ul className="relative" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map(({ index, start }) => {
            const item = shown[index];
            if (!item) return null;
            const label = STATE[workStateOf(item)];
            return (
              <li
                key={item.videoId}
                aria-setsize={shown.length}
                aria-posinset={index + 1}
                className="absolute inset-x-0 top-0"
                style={{ height: ROW_HEIGHT, transform: `translateY(${start}px)` }}
              >
                <button
                  type="button"
                  aria-current={item.videoId === currentId ? 'true' : undefined}
                  onClick={() => onPick(item.videoId)}
                  className="flex size-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs hover:bg-navy-800 focus-visible:-outline-offset-2 aria-[current]:bg-navy-800"
                >
                  <span className="truncate">{item.videoId}</span>
                  <Badge tone={label.tone}>{label.label}</Badge>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}

/** The list exists only in this browser profile, so it can be saved and put back. */
function KeepSafe({
  items,
  sessions,
}: {
  items: readonly WorkItem[];
  sessions: readonly Session[];
}) {
  const run = useAppStore((s) => s.run);
  const notify = useAppStore((s) => s.notify);
  const pending = useAppStore((s) => s.pending);
  const [step, setStep] = useState<
    'backup' | 'csv' | 'tracks' | 'report' | 'pilot' | 'clear' | null
  >(null);

  const pilot = useMemo(
    () =>
      JSON.stringify(
        workPilot(items, {
          appVersion: chrome.runtime.getManifest().version,
          build: __BUILD_ID__,
        }),
        null,
        2,
      ),
    [items],
  );

  const save = (kind: 'backup' | 'csv' | 'tracks' | 'report') => {
    const now = new Date().toISOString();
    const name = `work-list_${now.slice(0, 10)}`;
    if (kind === 'backup') saveFile(`${name}_backup.json`, backupOf(items, sessions, now), 'json');
    else if (kind === 'csv') saveFile(`${name}.csv`, workCsv(items), 'csv');
    else if (kind === 'report') {
      const appVersion = chrome.runtime.getManifest().version;
      saveFile(
        `${name}_report.json`,
        reportJson(items, sessions, { savedAt: now, appVersion }),
        'json',
      );
    } else saveFile(`${name}_tracks.csv`, tracksCsv(items), 'csv');
    setStep(null);
    notify({ tone: 'ok', text: 'Saved on this computer.' });
  };

  return (
    <Card title="Save the list">
      <div className="flex flex-col gap-2.5 text-xs">
        <p className="text-ink-mute">
          The list is kept in this browser only. Removing the extension deletes it.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setStep('backup')}>Save backup</Button>
          <Button onClick={() => setStep('csv')}>Save as CSV</Button>
          <Button onClick={() => setStep('tracks')}>Save tracks as CSV</Button>
          <Button onClick={() => setStep('report')}>Save report as JSON</Button>
          <Button onClick={() => setStep('pilot')}>Save numbers only</Button>
          <Button tone="danger" onClick={() => setStep('clear')}>
            Empty the list
          </Button>
        </div>
        {(step === 'backup' || step === 'csv' || step === 'tracks' || step === 'report') && (
          <Review
            key={step}
            title={
              step === 'backup'
                ? 'Save a backup'
                : step === 'report'
                  ? 'Save a report'
                  : 'Save as CSV'
            }
            statements={['It names my videos. I will keep it on this computer.']}
            saveLabel="Save file"
            onSave={() => save(step)}
            onCancel={() => setStep(null)}
          >
            <p>
              {plural(items.length, 'video ID')}, what you noted about each, and when. No titles or
              names.{' '}
              {step === 'backup' &&
                `With ${plural(sessions.length, 'session')}, so it can all be put back.`}
            </p>
          </Review>
        )}
        {step === 'pilot' && (
          <Review
            key={pilot}
            title="Numbers, exactly as they will be saved"
            statements={['I read it. It names no video.']}
            saveLabel="Save numbers"
            onSave={() => {
              saveFile('work-list_pilot.json', `${pilot}\n`, 'json');
              setStep(null);
            }}
            onCancel={() => setStep(null)}
          >
            <Exact label="Pilot numbers" text={pilot} />
          </Review>
        )}
        {step === 'clear' && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setStep(null)}>Keep the list</Button>
            <Button
              tone="danger"
              disabled={pending !== null}
              onClick={() => {
                setStep(null);
                void run({ type: 'worklist.clear' }, 'The list is empty. YouTube is unchanged.');
              }}
            >
              Delete {plural(items.length, 'note')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function Restore() {
  const run = useAppStore((s) => s.run);
  const notify = useAppStore((s) => s.notify);
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const backup = file.size > MAX_BACKUP_BYTES ? null : readBackup(await file.text());
    input.value = '';
    if (!backup) notify({ tone: 'error', text: 'This is not an undamaged work list backup.' });
    else {
      const sessions = backup.schema === 2 ? backup.sessions : [];
      await run(
        { type: 'worklist.restore', items: backup.items, sessions },
        (result) =>
          `Backup put back: ${plural(result.added, 'note')} added or updated, ` +
          `${plural(result.sessions, 'session')} added. Newer notes were kept` +
          (result.kept > 0
            ? `, and ${plural(result.kept, 'note')} with recorded removals stayed as they are.`
            : '.'),
      );
    }
  };
  return (
    <Card title="Put a backup back">
      <label className="text-xs">
        <span className="mb-1 block font-medium">Backup (.json)</span>
        <input
          type="file"
          accept=".json,application/json"
          onChange={(event) => void choose(event)}
          className={FILE}
        />
      </label>
    </Card>
  );
}

/** The way through one video. The extension never does any step in Studio. */
const WORKFLOW = [
  'Open the video in Studio, on its Subtitles page.',
  'Note every subtitle track you see: language, kind, and name if two look alike.',
  'Note whether each track has a backup. Download uploaded tracks first if you may need them.',
  'Approve a scope: the exact tracks, counted, with the number typed back.',
  'In Studio, delete one approved track yourself, on its own row.',
  'Press F5, then check that track is gone and nothing else changed.',
  'Record what you saw: removed and checked, not removed, or not sure.',
  'Do the same for every approved track of the video, then go on to the next video.',
  'Come back for the later looks after a day, a week and a month.',
] as const;
