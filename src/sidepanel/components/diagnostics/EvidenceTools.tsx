import { useMemo, useState, type ChangeEvent } from 'react';
import {
  bundleFileName,
  createBundle,
  DeclarationSchema,
  MAX_FILE_BYTES,
  readBundle,
  type EvidenceBundle,
} from '@/core/evidence/bundle';
import { compare, inspect } from '@/core/evidence/inspect';
import { EvidenceError, sanitize, textCandidates, type RawNode } from '@/core/evidence/sanitize';
import { SENSITIVE_LABEL, type SensitiveKind } from '@/core/evidence/sensitive';
import { ScenarioSchema, type Scenario } from '@/core/studio/contract';
import { Badge, Button, Card } from '@/sidepanel/components/ui';
import { saveFile } from '@/sidepanel/download';
import { readSavedPage } from '@/sidepanel/evidence-dom';
import { formatCount, plural } from '@/sidepanel/format';
import { useAppStore } from '@/sidepanel/store/app-store';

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

const FILE =
  'w-full text-xs text-ink-mute file:mr-2 file:cursor-pointer file:rounded-lg file:bg-navy-700 file:px-3 file:py-1.5 file:font-semibold file:text-ink hover:file:bg-navy-600';
const FIELD = 'h-8 rounded-lg border border-navy-600 bg-navy-800 px-2 text-xs';

function describeError(error: unknown): string {
  return error instanceof EvidenceError ? error.message : 'The file could not be read.';
}

async function readText(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new EvidenceError('The file is too large (15 MB at most).');
  return file.text();
}

export function EvidenceTools() {
  const [bundles, setBundles] = useState<readonly EvidenceBundle[]>([]);
  return (
    <>
      <Card title="Studio page evidence" action={<Badge tone="warn">NOT VERIFIED</Badge>}>
        <p className="text-ink-mute">
          Works on files you choose, on this device. Nothing is uploaded or stored. Looking at
          evidence here never changes how subtitles are classified.
        </p>
      </Card>
      <SanitizeCard
        onMade={(bundle) => setBundles((old) => [...old.filter((b) => b !== bundle), bundle])}
      />
      <InspectCard bundles={bundles} onChange={setBundles} />
    </>
  );
}

function SanitizeCard({ onMade }: { onMade: (bundle: EvidenceBundle) => void }) {
  const notify = useAppStore((s) => s.notify);
  const [page, setPage] = useState<RawNode | null>(null);
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState('');
  const [scenario, setScenario] = useState<Scenario | ''>('');
  const [uiLanguage, setUiLanguage] = useState('en');
  const [capturedOn, setCapturedOn] = useState(() => new Date().toISOString().slice(0, 10));

  const candidates = useMemo(() => (page ? textCandidates(page) : []), [page]);
  const result = useMemo(() => (page ? sanitize(page, keep) : null), [page, keep]);
  const declaration = DeclarationSchema.safeParse({ scenario, uiLanguage, capturedOn });
  const shown = candidates
    .filter(({ text }) => text.toLowerCase().includes(search.toLowerCase()))
    .slice(0, 60);

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setPage(null);
    setKeep(new Set());
    // Never carried over: a capture described by the previous one's answer is worse than none.
    setScenario('');
    try {
      const next = readSavedPage(await readText(file));
      sanitize(next, new Set()); // Refuses what cannot be handled before anything is shown.
      setPage(next);
    } catch (error) {
      notify({ tone: 'error', text: describeError(error) });
    } finally {
      input.value = '';
    }
  };
  const save = async () => {
    if (!result || !declaration.success) return;
    try {
      const bundle = await createBundle(result, declaration.data);
      saveFile(bundleFileName(bundle), `${JSON.stringify(bundle, null, 1)}\n`, 'json');
      onMade(bundle);
      setPage(null);
      notify({ tone: 'ok', text: 'Sanitized file saved. Read it yourself before sharing it.' });
    } catch (error) {
      notify({ tone: 'error', text: describeError(error) });
    }
  };

  return (
    <Card title="1. Sanitize a saved page">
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
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setPage(null)}>Discard</Button>
              <Button tone="primary" disabled={!declaration.success} onClick={() => void save()}>
                Save sanitized file
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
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
    <Card title="2. Inspect sanitized files">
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
