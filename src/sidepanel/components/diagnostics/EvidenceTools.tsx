import { useDeferredValue, useMemo, useState, type ChangeEvent } from 'react';
import {
  bundleFileName,
  createBundle,
  DeclarationSchema,
  MAX_FILE_BYTES,
  readBundle,
  type EvidenceBundle,
} from '@/core/evidence/bundle';
import { compare, inspect, stringsIn } from '@/core/evidence/inspect';
import { pilotReport, type PilotProblem } from '@/core/evidence/pilot';
import {
  parsePrivateWords,
  presentIn,
  remaining,
  type PrivateWords,
} from '@/core/evidence/private';
import { EvidenceError, sanitize, textCandidates, type Sanitized } from '@/core/evidence/sanitize';
import { SENSITIVE_LABEL, type SensitiveKind } from '@/core/evidence/sensitive';
import { ScenarioSchema, type Scenario } from '@/core/studio/contract';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { saveFile } from '@/sidepanel/download';
import { MAX_PAGE_BYTES, readSavedPage, type SavedPage } from '@/sidepanel/evidence-dom';
import { formatCount, plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';
import { Exact, FIELD, FILE, Review } from './evidence-ui';
import { GuidedCollection } from './GuidedCollection';

const SCENARIO_LABEL: Record<Scenario, string> = {
  'subtitles-list': 'Subtitles list',
  'automatic-only': 'A video with automatic only',
  'manual-only': 'A video with manual only',
  'both-same-language': 'Automatic and manual, same language',
  'several-languages': 'Several languages',
  'no-subtitles': 'No subtitles',
  processing: 'Still processing',
  'channel-identity': 'Signed-in channel',
  'caption-actions': 'Subtitle options menu',
};

function describeError(error: unknown): string {
  return error instanceof EvidenceError ? error.message : 'The file could not be read.';
}

async function readText(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new EvidenceError('The file is too large (15 MB at most).');
  return file.text();
}

const PROBLEM: Record<PilotProblem, string> = {
  'too-large': 'The file is too large (40 MB at most).',
  'too-many-elements': 'The page has too many elements to read safely.',
  'too-many-ids': 'The page names too many videos or channels to check safely.',
  'too-deep': 'The page is nested too deeply to read safely.',
  empty: 'There is no page content in this file.',
  unreadable: 'The file could not be read.',
};

/** Never throws: what went wrong is part of the result, so it can be reported without the page. */
async function readPage(file: File): Promise<SavedPage> {
  const nothing = { kilobytes: Math.round(file.size / 1_024), elements: 0, depth: 0 };
  const facts = { ...nothing, customElementTypes: 0, closedParts: 0, frames: 0 };
  if (file.size > MAX_PAGE_BYTES) return { facts, problem: 'too-large', page: null, ids: [] };
  try {
    return readSavedPage(await file.text());
  } catch {
    return { facts, problem: 'unreadable', page: null, ids: [] };
  }
}

export function EvidenceTools() {
  const [bundles, setBundles] = useState<readonly EvidenceBundle[]>([]);
  const [privateText, setPrivateText] = useState('');
  // Typing stays quick: everything is checked again once there is time.
  const typed = useDeferredValue(privateText);
  const own = useMemo(() => parsePrivateWords(typed), [typed]);
  const settled = typed === privateText;

  return (
    <>
      <Card title="Studio evidence" action={<Badge tone="warn">NOT VERIFIED</Badge>}>
        <p className="text-ink-mute">
          You look at Studio and write down what you see. The extension does not read Studio.
          Nothing is uploaded or stored, and nothing is saved before you have reviewed it.
        </p>
      </Card>
      <Card title="1. Private words">
        <label className="text-xs">
          <span className="mb-1 block font-medium">Private words to check, one per line</span>
          <span className="mb-1 block text-ink-mute">
            Your name, channel name, handle, email, this video’s title. Used on this device only,
            and never saved.
          </span>
          <textarea
            rows={3}
            value={privateText}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setPrivateText(event.target.value)}
            className="w-full rounded-lg border border-navy-600 bg-navy-800 p-2 text-xs"
          />
        </label>
        {own.ignored > 0 && (
          <p className="mt-1 text-xs text-warn">
            {plural(own.ignored, 'private word')} not used: 3 to 200 characters each, 40 at most.
          </p>
        )}
      </Card>
      <GuidedCollection own={own} settled={settled} />
      <details>
        <summary className="cursor-pointer text-xs font-semibold text-ink-soft">
          Page structure (on hold)
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <p className="text-xs text-warn">
            Not needed for the first example. Saving a Studio page puts a complete signed-in page on
            this computer. Use this only after you and the owner decided to.
          </p>
          <SanitizeCard
            own={own}
            settled={settled}
            onMade={(bundle) => setBundles((old) => [...old.filter((b) => b !== bundle), bundle])}
          />
          <InspectCard bundles={bundles} onChange={setBundles} />
        </div>
      </details>
    </>
  );
}

/** A finished file, and exactly what it was made from: any change since needs a new review. */
interface Made {
  bundle: EvidenceBundle;
  result: Sanitized;
  declared: string;
}

function SanitizeCard({
  own,
  settled,
  onMade,
}: {
  own: PrivateWords;
  /** Whether `own` is what is in the box right now. */
  settled: boolean;
  onMade: (bundle: EvidenceBundle) => void;
}) {
  const notify = useAppStore((s) => s.notify);
  const [saved, setSaved] = useState<SavedPage | null>(null);
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState('');
  const [scenario, setScenario] = useState<Scenario | ''>('');
  const [uiLanguage, setUiLanguage] = useState('en');
  const [made, setMade] = useState<Made | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [capturedOn, setCapturedOn] = useState(() => new Date().toISOString().slice(0, 10));

  const page = saved?.page ?? null;
  const ids = useMemo(() => saved?.ids ?? [], [saved]);
  const banned = useMemo(() => [...ids, ...own.words], [ids, own]);
  const candidates = useMemo(() => (page ? textCandidates(page, banned) : []), [page, banned]);
  const result = useMemo(() => (page ? sanitize(page, keep, banned) : null), [page, keep, banned]);
  const onPage = useMemo(() => (page ? presentIn(page, own.words) : 0), [page, own]);
  const left = result ? remaining(result.root, own.words) : 0;
  const idsLeft = result ? remaining(result.root, ids) : 0;
  const clean = left === 0 && idsLeft === 0 && settled;
  const declaration = DeclarationSchema.safeParse({ scenario, uiLanguage, capturedOn });
  const shown = candidates
    .filter(({ text }) => text.toLowerCase().includes(search.toLowerCase()))
    .slice(0, 60);

  const discard = () => {
    setSaved(null);
    setKeep(new Set());
    setMade(null);
    setReport(null);
    // Never carried over: a capture described by the previous one's answer is worse than none.
    setScenario('');
  };
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    discard();
    const next = await readPage(file);
    setSaved(next);
    if (next.problem) notify({ tone: 'error', text: PROBLEM[next.problem] });
    input.value = '';
  };
  const declared = JSON.stringify([scenario, uiLanguage, capturedOn]);
  const bundle =
    made && made.result === result && made.declared === declared && clean ? made.bundle : null;
  const prepare = async () => {
    if (!result || !declaration.success) return;
    try {
      setMade({ bundle: await createBundle(result, declaration.data, banned), result, declared });
    } catch (error) {
      notify({ tone: 'error', text: describeError(error) });
    }
  };
  const save = (reviewed: EvidenceBundle) => {
    saveFile(bundleFileName(reviewed), `${JSON.stringify(reviewed, null, 1)}\n`, 'json');
    onMade(reviewed);
    discard();
    notify({ tone: 'ok', text: 'Sanitized file saved on this computer.' });
  };
  const currentReport =
    saved &&
    JSON.stringify(
      pilotReport({
        appVersion: chrome.runtime.getManifest().version,
        build: __BUILD_ID__,
        scenario: scenario === '' ? null : scenario,
        uiLanguage: declaration.success ? declaration.data.uiLanguage : null,
        facts: saved.facts,
        problem: saved.problem,
        result,
        privateWords: { given: own.words.length, onPage, left },
        ids: { found: ids.length, left: idsLeft },
      }),
      null,
      2,
    );

  return (
    <Card title="Sanitize a saved page">
      <div className="flex flex-col gap-3">
        <p className="text-xs text-ink-mute">
          Keeps the page structure. Removes code, links, IDs and all wording except what you tick.
        </p>
        <label className="text-xs">
          <span className="mb-1 block font-medium">Saved page (.html)</span>
          <input
            type="file"
            accept=".html,.htm,text/html"
            onChange={(event) => void choose(event)}
            className={FILE}
          />
        </label>
        {saved && (
          <div className="rounded-lg bg-navy-800 p-2.5 text-xs">
            <p>
              Saved page: {formatCount(saved.facts.kilobytes)} KB,{' '}
              {plural(saved.facts.elements, 'element')},{' '}
              {plural(saved.facts.closedParts, 'closed part')},{' '}
              {plural(saved.facts.frames, 'frame')}.
            </p>
            {saved.problem && <p className="mt-1 text-danger">{PROBLEM[saved.problem]}</p>}
            {page && (
              <>
                <p className={`mt-1 ${clean ? 'text-ok' : 'text-danger'}`}>
                  Private words: {formatCount(own.words.length)} checked, {formatCount(onPage)} on
                  the page, {formatCount(left)} left. IDs: {formatCount(ids.length)} on the page,{' '}
                  {formatCount(idsLeft)} left.
                </p>
                {own.words.length === 0 && (
                  <p className="mt-1 text-warn">Enter private words, so they can be checked.</p>
                )}
                {own.words.length > 0 && onPage === 0 && (
                  <p className="mt-1 text-warn">
                    None was found on the page. Check the spelling, or this may be the wrong file.
                  </p>
                )}
              </>
            )}
          </div>
        )}
        {saved && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setReport(currentReport)}>Review pilot report</Button>
            {!page && <Button onClick={discard}>Discard</Button>}
          </div>
        )}
        {report !== null && report === currentReport && (
          <Review
            key={report}
            title="Pilot report, exactly as it will be saved"
            statements={['I read it. It contains numbers only.']}
            saveLabel="Save pilot report (numbers only)"
            onSave={() => {
              saveFile('evidence-pilot.json', `${report}\n`, 'json');
              setReport(null);
              notify({ tone: 'ok', text: 'Pilot report saved. It contains numbers only.' });
            }}
            onCancel={() => setReport(null)}
          >
            <Exact label="Pilot report" text={report} />
          </Review>
        )}
        {page && result && (
          <>
            <Removed
              elements={result.nodes}
              texts={result.removed.texts}
              sensitive={result.removed.sensitive}
            />
            <fieldset className="min-w-0">
              <legend className="text-xs font-medium">Wording to keep</legend>
              <p className="my-1 text-xs text-ink-mute">
                Tick only labels made by YouTube. Never titles, names or private words.
              </p>
              <input
                type="search"
                aria-label="Find wording"
                placeholder="Find wording"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className={`${FIELD} mb-1.5 w-full`}
              />
              <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto" tabIndex={-1}>
                {shown.map(({ text, count }) => (
                  <li key={text}>
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-violet-500"
                        checked={keep.has(text)}
                        onChange={(event) => {
                          const next = new Set(keep);
                          if (event.target.checked) next.add(text);
                          else next.delete(text);
                          setKeep(next);
                        }}
                      />
                      <span className="min-w-0 flex-1 break-words">{text}</span>
                      <span className="text-ink-mute tabular-nums">×{formatCount(count)}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {candidates.length === 0 && (
                <p className="text-xs text-ink-mute">No short wording was found.</p>
              )}
            </fieldset>
            <div className="flex flex-col gap-2 text-xs">
              <label className="flex items-center justify-between gap-2">
                This page shows
                <select
                  value={scenario}
                  onChange={(event) => setScenario(ScenarioSchema.parse(event.target.value))}
                  className={`${FIELD} max-w-[60%] min-w-0`}
                >
                  <option value="" disabled>
                    Choose
                  </option>
                  {ScenarioSchema.options.map((option) => (
                    <option key={option} value={option}>
                      {SCENARIO_LABEL[option]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center justify-between gap-2">
                Studio language code
                <input
                  value={uiLanguage}
                  onChange={(event) => setUiLanguage(event.target.value)}
                  className={`${FIELD} w-24`}
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                Saved on
                <input
                  type="date"
                  value={capturedOn}
                  onChange={(event) => setCapturedOn(event.target.value)}
                  className={FIELD}
                />
              </label>
            </div>
            {!declaration.success && (
              <p className="text-xs text-warn">
                {scenario === ''
                  ? 'Choose what this page shows.'
                  : 'Check the language code (for example en) and date.'}
              </p>
            )}
            {bundle ? (
              <Review
                key={bundle.digest}
                title="Everything with words in this file"
                statements={[
                  'I read every word above. Nothing in it is private.',
                  'I will delete the saved page and its folder.',
                ]}
                saveLabel="Save sanitized file"
                onSave={() => save(bundle)}
                onCancel={() => setMade(null)}
              >
                <FileWords bundle={bundle} />
              </Review>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button onClick={discard}>Discard</Button>
                <Button
                  tone="primary"
                  disabled={!declaration.success || !clean || own.words.length === 0}
                  onClick={() => void prepare()}
                >
                  Review file
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

/** The rest of a file is brackets and repetition: every different string in it is listed here. */
function FileWords({ bundle }: { bundle: EvidenceBundle }) {
  const text = useMemo(() => {
    const { wording, values, names } = stringsIn(bundle.page);
    const list = (title: string, strings: string[]) =>
      `${title} (${strings.length}): ${strings.join(' · ')}`;
    return [
      list('Wording', wording),
      list('Attribute words', values),
      list('Element and attribute names', names),
    ].join('\n\n');
  }, [bundle]);
  return <Exact label="Words in the file" text={text} />;
}

function Removed({
  elements,
  texts,
  sensitive,
}: {
  elements: number;
  texts: number;
  sensitive: Partial<Record<SensitiveKind, number>>;
}) {
  const kinds = Object.entries(sensitive) as [SensitiveKind, number][];
  return (
    <div className="rounded-lg bg-navy-800 p-2.5 text-xs">
      <p>
        {plural(elements, 'element')} kept, {plural(texts, 'piece')} of wording removed.
      </p>
      {kinds.length > 0 && (
        <p className="mt-1 text-ink-mute">
          Also removed:{' '}
          {kinds.map(([kind, n]) => `${formatCount(n)} × ${SENSITIVE_LABEL[kind]}`).join(', ')}.
        </p>
      )}
    </div>
  );
}

function InspectCard({
  bundles,
  onChange,
}: {
  bundles: readonly EvidenceBundle[];
  onChange: (bundles: readonly EvidenceBundle[]) => void;
}) {
  const notify = useAppStore((s) => s.notify);
  const comparison = useMemo(() => compare(bundles), [bundles]);

  const add = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const files = [...(input.files ?? [])];
    const next = new Map(bundles.map((bundle) => [bundle.digest, bundle]));
    try {
      for (const file of files) {
        const bundle = await readBundle(await readText(file));
        next.set(bundle.digest, bundle);
      }
    } catch (error) {
      notify({ tone: 'error', text: describeError(error) });
    } finally {
      onChange([...next.values()]);
      input.value = '';
    }
  };

  return (
    <Card title="Inspect sanitized files">
      <div className="flex flex-col gap-3">
        <label className="text-xs">
          <span className="mb-1 block font-medium">Sanitized files (.json)</span>
          <input
            type="file"
            multiple
            accept=".json,application/json"
            onChange={(event) => void add(event)}
            className={FILE}
          />
        </label>
        {bundles.length > 0 && (
          <>
            <ul className="flex flex-col gap-2">
              {bundles.map((bundle) => (
                <BundleRow key={bundle.digest} bundle={bundle} />
              ))}
            </ul>
            <div className="text-xs">
              <p className="font-medium">What differs when subtitles are automatic</p>
              {comparison.candidates.length > 0 ? (
                <>
                  <p className="my-1 text-ink-mute">
                    Candidates to look into, NOT VERIFIED. Not used for anything.
                  </p>
                  <ul className="flex list-disc flex-col gap-0.5 pl-4 break-all">
                    {comparison.candidates.slice(0, 40).map((candidate) => (
                      <li key={candidate}>{candidate}</li>
                    ))}
                  </ul>
                  {comparison.candidates.length > 40 && (
                    <p className="mt-1 text-ink-mute">
                      And {formatCount(comparison.candidates.length - 40)} more.
                    </p>
                  )}
                </>
              ) : (
                <p className="my-1 text-ink-mute">Nothing found.</p>
              )}
              {comparison.gaps.map((gap) => (
                <p key={gap} className="mt-1 text-warn">
                  {gap}
                </p>
              ))}
            </div>
            <Button className="self-start" onClick={() => onChange([])}>
              Clear
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

function BundleRow({ bundle }: { bundle: EvidenceBundle }) {
  const facts = inspect(bundle);
  return (
    <li className="rounded-lg bg-navy-800 p-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 font-medium">
          {SCENARIO_LABEL[bundle.declared.scenario]}{' '}
          <span className="font-normal text-ink-mute">
            ({bundle.declared.uiLanguage}, as you described it)
          </span>
        </p>
        <Badge tone={facts.status === 'VERIFIED' ? 'ok' : 'warn'}>{facts.status}</Badge>
      </div>
      <p className="mt-1 text-ink-mute">
        {plural(facts.elements, 'element')}, {plural(facts.customElements.length, 'custom element')}
        .
      </p>
      {facts.wording.length > 0 && (
        <p className="mt-1 break-words text-ink-mute">
          Wording kept: {facts.wording.slice(0, 20).join(' · ')}
        </p>
      )}
    </li>
  );
}
