import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { buildPlan, type Exclusion } from '@/core/removal/plan';
import { reads } from '@/sidepanel/data';
import { formatCount, languageName, plural } from '@/sidepanel/format';
import { NO_LANGUAGE } from '@/core/removal/plan';
import { EXCLUSION_LABEL } from '@/sidepanel/labels';
import { useAppStore } from '@/sidepanel/store/app-store';
import { Badge, Button, Card } from './ui';

/** Shows exactly what a simulation would do and asks for approval of exactly that. */
export function SimulationCard({ channelId }: { channelId: string }) {
  const inputs = useLiveQuery(() => reads.inventory.planInputs(channelId), [channelId]);
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const stopped = useAppStore((s) => s.status?.settings.emergencyStop ?? true);
  const [skippedLanguages, setSkippedLanguages] = useState<readonly string[]>([]);
  /** The digest that was approved, so any change to the plan withdraws the approval. */
  const [approved, setApproved] = useState<string | null>(null);

  const all = useMemo(
    () => (inputs ? buildPlan(inputs.videos, inputs.tracks, null) : null),
    [inputs],
  );
  const plan = useMemo(() => {
    if (!inputs || !all) return null;
    const chosen = all.byLanguage
      .map((l) => l.languageTag)
      .filter((tag) => !skippedLanguages.includes(tag));
    return buildPlan(inputs.videos, inputs.tracks, chosen);
  }, [inputs, all, skippedLanguages]);

  if (!all || !plan || all.targets.length === 0) return null;
  const { approval } = plan;
  const isApproved = approval !== null && approved === approval.digest;
  const kept = (Object.entries(plan.excluded) as [Exclusion, number][]).filter(([, n]) => n > 0);

  return (
    <Card title="Simulate removal" action={<Badge tone="warn">Demo only</Badge>}>
      <div className="flex flex-col gap-3">
        <p className="text-ink-mute">
          A rehearsal on invented data. Every track can be removed, automatic or uploaded. Each is
          checked again before and after, and nothing on YouTube changes.
        </p>

        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-ink-soft">
            Tracks to include, of every kind
          </legend>
          <div className="flex flex-col gap-1.5">
            {all.byLanguage.map(({ languageTag, tracks }) => (
              <label key={languageTag} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="size-4 accent-violet-500"
                  checked={!skippedLanguages.includes(languageTag)}
                  onChange={(event) =>
                    setSkippedLanguages((previous) =>
                      event.target.checked
                        ? previous.filter((tag) => tag !== languageTag)
                        : [...previous, languageTag],
                    )
                  }
                />
                <span className="flex-1">
                  {languageTag === NO_LANGUAGE ? 'Language not stated' : languageName(languageTag)}
                </span>
                <span className="font-semibold tabular-nums">{formatCount(tracks)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <p className="mb-1.5 text-xs font-medium text-ink-soft">Tracks left alone</p>
          <dl className="flex flex-col gap-1 text-xs">
            {kept.map(([exclusion, n]) => (
              <div key={exclusion} className="flex justify-between gap-2">
                <dt className="text-ink-mute">{EXCLUSION_LABEL[exclusion]}</dt>
                <dd className="font-semibold tabular-nums">{formatCount(n)}</dd>
              </div>
            ))}
          </dl>
        </div>

        {approval ? (
          <>
            <label className="flex items-start gap-2 rounded-lg bg-navy-800 p-2.5 text-xs">
              <input
                type="checkbox"
                className="mt-px size-4 shrink-0 accent-violet-500"
                checked={isApproved}
                onChange={(event) => setApproved(event.target.checked ? approval.digest : null)}
              />
              <span>
                I approve simulating removal of {plural(approval.tracks, 'track')} in{' '}
                {plural(approval.videos, 'demo video')}: {formatCount(plan.byKind.asr)} automatic,{' '}
                {formatCount(plan.byKind.manual)} uploaded, {formatCount(plan.byKind.unknown)}{' '}
                unidentified.
              </span>
            </label>
            <Button
              tone="primary"
              className="self-start"
              disabled={!isApproved || stopped || pending !== null}
              onClick={() =>
                void run(
                  {
                    type: 'simulation.create',
                    requestId: crypto.randomUUID(),
                    channelId,
                    plan: approval,
                  },
                  'Simulation started.',
                )
              }
            >
              Start simulation
            </Button>
          </>
        ) : (
          <p className="text-xs text-warn">Choose at least one language.</p>
        )}
      </div>
    </Card>
  );
}
