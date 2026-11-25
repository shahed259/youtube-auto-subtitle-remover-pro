import { useMemo, useState, type ChangeEvent } from 'react';
import { CollectItemSchema, GUIDE, NEVER_CLICK, type CollectItem } from '@/core/evidence/guide';
import {
  classificationOf,
  createObservation,
  draftProblems,
  isIndependent,
  MAX_RECORD_BYTES,
  observationFileName,
  progressOf,
  readObservation,
  type Basis,
  type IdentityAnswers,
  type KnownKind,
  type Observation,
  type ObservationDraft,
  type ReportedTrack,
} from '@/core/evidence/observation';
import type { PrivateWords } from '@/core/evidence/private';
import { EvidenceError, MAX_KEPT_LENGTH, tidy } from '@/core/evidence/sanitize';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { saveFile } from '@/sidepanel/download';
import { plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';
import { Choice, Exact, FIELD, FILE, Review, Row, Tick } from './evidence-ui';
import { ScreenshotCleaner } from './ScreenshotCleaner';

const ITEMS = Object.fromEntries(
  CollectItemSchema.options.map((item, i) => [item, `${i + 1}. ${GUIDE[item].label}`]),
) as Record<CollectItem, string>;
const KIND: Record<KnownKind, string> = {
  unknown: 'I do not know',
  automatic: 'Automatic',
  manual: 'Uploaded by a person',
};
const BASIS: Record<Basis, string> = {
  'not-sure': 'I am not sure',
  'never-uploaded': 'Nobody ever uploaded any',
  uploaded: 'I or a colleague uploaded it',
  told: 'Someone in charge told me',
  'studio-wording': 'Only because Studio says so',
};
const ROLE = { editor: 'Editor', 'editor-limited': 'Editor (Limited)', other: 'Other' } as const;
const SAMPLE = { '1': 'First', '2': 'Second', '3': 'Third' } as const;
const ANSWER = { 'not-sure': 'Not sure', yes: 'Yes', no: 'No' } as const;
const QUESTIONS: Record<keyof IdentityAnswers, string> = {
  addressShowsId: 'Address contains an ID starting with UC',
  pageShowsSameId: 'Page or menu shows that same ID',
  menuShowsChannel: 'Menu shows the channel name',
};
const NO_ANSWERS: IdentityAnswers = {
  addressShowsId: 'not-sure',
  pageShowsSameId: 'not-sure',
  menuShowsChannel: 'not-sure',
};
const AGREED = {
  permitted: 'I am allowed to look at these pages and write down what I see.',
  publicOnly: 'I use public videos only, none that is private or unlisted.',
  nothingChanged: 'I only looked. I changed nothing in Studio.',
} as const;
const NOT_AGREED = { permitted: false, publicOnly: false, nothingChanged: false };
const NEW_TRACK: ReportedTrack = { language: '', kind: 'unknown', basis: 'not-sure', wording: '' };
const MAX_ROWS = 12;

/** A finished record, and exactly the answers it was made from. */
interface Made {
  record: Observation;
  of: ObservationDraft;
}

export function GuidedCollection({ own, settled }: { own: PrivateWords; settled: boolean }) {
  const notify = useAppStore((s) => s.notify);
  const [records, setRecords] = useState<readonly Observation[]>([]);
  const [item, setItem] = useState<CollectItem>('automatic-only');
  const [sample, setSample] = useState<keyof typeof SAMPLE>('1');
  const [role, setRole] = useState<keyof typeof ROLE>('editor');
  const [uiLanguage, setUiLanguage] = useState('en');
  const [observedOn, setObservedOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [agreed, setAgreed] = useState(NOT_AGREED);
  const [tracks, setTracks] = useState<readonly ReportedTrack[]>([]);
  const [pageWording, setPageWording] = useState('');
  const [answers, setAnswers] = useState(NO_ANSWERS);
  const [picture, setPicture] = useState<string | null>(null);
  const [made, setMade] = useState<Made | null>(null);

  const guide = GUIDE[item];
  const aboutChannel = item === 'channel-identity';
  const draft = useMemo(
    (): ObservationDraft => ({
      item,
      sample: Number(sample),
      uiLanguage: uiLanguage.trim(),
      observedOn,
      role,
      tracks: tracks.map((track) => ({
        ...track,
        language: track.language.trim(),
        wording: tidy(track.wording),
      })),
      pageWording: tidy(pageWording),
      identity: aboutChannel ? answers : null,
      picture,
      confirmed: { permitted: true, publicOnly: true, nothingChanged: true },
    }),
    [
      item,
      sample,
      uiLanguage,
      observedOn,
      role,
      tracks,
      pageWording,
      aboutChannel,
      answers,
      picture,
    ],
  );
  const problems = useMemo(() => draftProblems(draft, own.words), [draft, own]);
  const ticked = agreed.permitted && agreed.publicOnly && agreed.nothingChanged;
  const allowed = ticked && settled && problems.length === 0 && own.words.length > 0;
  // Belongs to exactly this draft: anything changed since needs a new review.
  const record = allowed && made?.of === draft ? made.record : null;

  // Never carried over: an example described by the previous one's answers is worse than none.
  const startOver = () => {
    setTracks([]);
    setPageWording('');
    setAnswers(NO_ANSWERS);
    setPicture(null);
    setAgreed(NOT_AGREED);
    setMade(null);
  };
  const edit = (index: number, change: Partial<ReportedTrack>) =>
    setTracks(tracks.map((track, i) => (i === index ? { ...track, ...change } : track)));
  const prepare = async () => {
    try {
      setMade({ record: await createObservation(draft, own.words), of: draft });
    } catch (error) {
      notify({ tone: 'error', text: describe(error) });
    }
  };
  const save = (reviewed: Observation) => {
    saveFile(observationFileName(reviewed), `${JSON.stringify(reviewed, null, 1)}\n`, 'json');
    setRecords([...records.filter((r) => r.digest !== reviewed.digest), reviewed]);
    startOver();
    notify({ tone: 'ok', text: 'Record saved on this computer.' });
  };

  return (
    <>
      <Card title="2. Choose what to look at">
        <div className="flex flex-col gap-2.5">
          <Choice
            label="Example"
            value={item}
            options={ITEMS}
            onChange={(next) => {
              setItem(next);
              setSample('1');
              startOver();
            }}
          />
          <Choice
            label={`Which one (${guide.needed} needed)`}
            value={sample}
            options={SAMPLE}
            onChange={(next) => {
              setSample(next);
              startOver();
            }}
          />
          <div className="rounded-lg bg-navy-800 p-2.5 text-xs">
            <p>
              <span className="font-semibold">Choose:</span> {guide.choose}
            </p>
            <p className="mt-1">
              <span className="font-semibold">Open:</span> {guide.open}
            </p>
            <p className="mt-1 font-semibold">Look at:</p>
            <ul className="list-disc pl-4">
              {guide.look.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="mt-1 text-warn">{NEVER_CLICK}</p>
          </div>
          {(Object.keys(AGREED) as (keyof typeof AGREED)[]).map((key) => (
            <Tick
              key={key}
              checked={agreed[key]}
              onChange={(checked) => setAgreed({ ...agreed, [key]: checked })}
            >
              {AGREED[key]}
            </Tick>
          ))}
        </div>
      </Card>

      <ScreenshotCleaner
        key={`${item}_${sample}`}
        name={`${item}_${sample}`}
        onSaved={setPicture}
      />

      <Card title="4. Write down what you saw">
        <div className="flex flex-col gap-2.5">
          <Choice label="Your role" value={role} options={ROLE} onChange={setRole} />
          <Row label="Language of Studio">
            <input
              value={uiLanguage}
              onChange={(event) => setUiLanguage(event.target.value)}
              className={`${FIELD} w-24`}
            />
          </Row>
          <Row label="Seen on">
            <input
              type="date"
              value={observedOn}
              onChange={(event) => setObservedOn(event.target.value)}
              className={FIELD}
            />
          </Row>
          {aboutChannel
            ? (Object.keys(QUESTIONS) as (keyof IdentityAnswers)[]).map((key) => (
                <Choice
                  key={key}
                  label={QUESTIONS[key]}
                  value={answers[key]}
                  options={ANSWER}
                  onChange={(value) => setAnswers({ ...answers, [key]: value })}
                />
              ))
            : tracks.map((track, index) => (
                <TrackFields
                  key={index}
                  number={index + 1}
                  track={track}
                  onChange={(change) => edit(index, change)}
                  onRemove={() => setTracks(tracks.filter((_, i) => i !== index))}
                />
              ))}
          {!aboutChannel && item !== 'no-subtitles' && tracks.length < MAX_ROWS && (
            <Button className="self-start" onClick={() => setTracks([...tracks, NEW_TRACK])}>
              Add subtitle row
            </Button>
          )}
          <label className="text-xs">
            Other Studio wording on the page (optional)
            <input
              value={pageWording}
              maxLength={MAX_KEPT_LENGTH}
              autoComplete="off"
              onChange={(event) => setPageWording(event.target.value)}
              className={`${FIELD} mt-1 w-full`}
            />
          </label>
          <p className="text-xs text-ink-mute">
            {picture ? 'A cleaned picture is linked.' : 'No cleaned picture is linked.'}
          </p>
          {!aboutChannel && !isIndependent(draft) && (
            <p className="text-xs text-warn">
              At least one row rests on Studio’s wording or a guess. It can be recorded, but does
              not count as a known example.
            </p>
          )}
          {own.words.length === 0 && (
            <p className="text-xs text-warn">Enter private words first, so they can be checked.</p>
          )}
          {!ticked && <p className="text-xs text-warn">Tick the three statements in step 2.</p>}
          {problems.map((problem) => (
            <p key={problem} className="text-xs text-warn">
              {problem}
            </p>
          ))}
          {record ? (
            <Review
              key={record.digest}
              title="Record, exactly as it will be saved"
              statements={[
                'I read every line above. Nothing in it is private.',
                'It says what I saw, not what I expect.',
              ]}
              saveLabel="Save record"
              onSave={() => save(record)}
              onCancel={() => setMade(null)}
            >
              <Exact label="Record" text={JSON.stringify(record, null, 1)} />
            </Review>
          ) : (
            <Button
              tone="primary"
              className="self-start"
              disabled={!allowed}
              onClick={() => void prepare()}
            >
              Review record
            </Button>
          )}
        </div>
      </Card>

      <Collected records={records} onChange={setRecords} />
    </>
  );
}

function describe(error: unknown): string {
  return error instanceof EvidenceError ? error.message : 'The record could not be made or read.';
}

function TrackFields({
  number,
  track,
  onChange,
  onRemove,
}: {
  number: number;
  track: ReportedTrack;
  onChange: (change: Partial<ReportedTrack>) => void;
  onRemove: () => void;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 rounded-lg bg-navy-800 p-2.5">
      <legend className="sr-only">Subtitle row {number}</legend>
      <Row label="Language code (en, bn, ...)">
        <input
          value={track.language}
          onChange={(event) => onChange({ language: event.target.value })}
          className={`${FIELD} w-24`}
        />
      </Row>
      <Choice
        label="I know it is"
        value={track.kind}
        options={KIND}
        onChange={(kind) => onChange({ kind })}
      />
      <Choice
        label="How I know"
        value={track.basis}
        options={BASIS}
        onChange={(basis) => onChange({ basis })}
      />
      <label className="text-xs">
        Words or badge beside it, exactly as shown
        <input
          value={track.wording}
          maxLength={MAX_KEPT_LENGTH}
          autoComplete="off"
          onChange={(event) => onChange({ wording: event.target.value })}
          className={`${FIELD} mt-1 w-full`}
        />
      </label>
      <Button className="self-start" aria-label={`Remove row ${number}`} onClick={onRemove}>
        Remove row
      </Button>
    </fieldset>
  );
}

function Collected({
  records,
  onChange,
}: {
  records: readonly Observation[];
  onChange: (records: readonly Observation[]) => void;
}) {
  const notify = useAppStore((s) => s.notify);
  const progress = useMemo(() => progressOf(records), [records]);

  const add = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const next = new Map(records.map((record) => [record.digest, record]));
    try {
      for (const file of [...(input.files ?? [])]) {
        // Checked before reading, so a wrong file (a saved page, say) is not even opened.
        if (file.size > MAX_RECORD_BYTES)
          throw new EvidenceError('This is not a record made here.');
        const record = await readObservation(await file.text());
        next.set(record.digest, record);
      }
    } catch (error) {
      notify({ tone: 'error', text: describe(error) });
    } finally {
      onChange([...next.values()]);
      input.value = '';
    }
  };

  return (
    <Card title="5. Collected so far" action={<Badge tone="warn">NOT VERIFIED</Badge>}>
      <div className="flex flex-col gap-2.5 text-xs">
        <p className="text-ink-mute">
          Kept until you leave this screen. To continue later, open the records you saved.
        </p>
        <label>
          <span className="mb-1 block font-medium">Saved records (.json)</span>
          <input
            type="file"
            multiple
            accept=".json,application/json"
            onChange={(event) => void add(event)}
            className={FILE}
          />
        </label>
        <ul className="flex flex-col gap-1">
          {progress.map(({ item, needed, usable, recorded, withPicture }) => (
            <li key={item} className="flex items-baseline justify-between gap-2">
              <span>{ITEMS[item]}</span>
              <span className={usable >= needed ? 'text-ok' : 'text-ink-mute'}>
                {usable} of {needed}
                {recorded > usable && `, ${recorded - usable} not counted`}
                {withPicture > 0 && `, ${plural(withPicture, 'picture')}`}
              </span>
            </li>
          ))}
        </ul>
        {records.map((record) => (
          <Classified key={record.digest} record={record} />
        ))}
        <p className="text-ink-mute">
          Records never change how subtitles are classified. Only reviewed evidence and a rule
          change could.
        </p>
      </div>
    </Card>
  );
}

function Classified({ record }: { record: Observation }) {
  const answer = classificationOf(record);
  if (!answer) return null;
  const statuses = answer.whenEmpty
    ? [answer.whenEmpty.status]
    : answer.tracks.map(({ status }) => status);
  return (
    <p className="rounded-lg bg-navy-800 p-2.5">
      {GUIDE[record.item].label} ({record.sample}): classified as{' '}
      <span className="font-semibold">{[...new Set(statuses)].join(', ')}</span>. What a person saw
      cannot confirm a track.
    </p>
  );
}
