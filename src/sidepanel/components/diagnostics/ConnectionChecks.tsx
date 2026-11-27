import { useState } from 'react';
import { FEATURES } from '@/core/flags';
import {
  capabilities,
  chromePermissions,
  type Capability,
  type ChromePermission,
} from '@/core/studio/capabilities';
import { chromeVersionOf, diagnosticReport } from '@/core/studio/diagnostic-report';
import { verifyIdentity } from '@/core/studio/identity';
import {
  evaluateReadiness,
  READ_AUTHORIZATION,
  type CheckStatus,
  type ReadinessCheck,
} from '@/core/studio/readiness';
import { PROBLEM_TEXT, sentence } from '@/core/studio/connection';
import { STUDIO_REGISTRY } from '@/core/studio/registry';
import { Badge, Button, Card, type Tone } from '@/sidepanel/components/ui';
import { reads } from '@/sidepanel/data';
import { saveFile } from '@/sidepanel/download';
import { useAppStore } from '@/sidepanel/store/app-store';

const TONE: Record<CheckStatus, Tone> = {
  OK: 'ok',
  'NOT VERIFIED': 'warn',
  OFF: 'neutral',
  UNAVAILABLE: 'neutral',
};
const STATUS_TEXT: Record<CheckStatus, string> = {
  OK: 'OK',
  'NOT VERIFIED': 'NOT VERIFIED',
  OFF: 'Off',
  UNAVAILABLE: 'Unavailable',
};

export function ConnectionChecks() {
  const connection = useAppStore((s) => s.connection);
  const problem = useAppStore((s) => s.connectionProblem);
  const refresh = useAppStore((s) => s.refreshStudio);
  const version = useAppStore((s) => s.status?.version);
  const notify = useAppStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const readiness = evaluateReadiness({
    connection,
    // Only the address is ever read, and an address is no proof, so there is nothing to pass on.
    identity: verifyIdentity({ signals: [], confirmed: null, viewId: 'panel' }),
    authorization: READ_AUTHORIZATION,
    flags: FEATURES,
    registry: STUDIO_REGISTRY,
  });

  const save = async () => {
    setBusy(true);
    try {
      const manifest = chrome.runtime.getManifest() as chrome.runtime.ManifestV3;
      const storage = await reads.maintenance.check().catch(() => null);
      const report = diagnosticReport({
        generatedAt: new Date().toISOString(),
        appVersion: version ?? manifest.version,
        chromeVersion: chromeVersionOf(navigator.userAgent),
        permissions: manifest.permissions ?? [],
        hosts: [...(manifest.host_permissions ?? [])].map(String),
        flags: FEATURES,
        connection,
        problem,
        panelBuild: __BUILD_ID__,
        readiness,
        storage: storage && {
          checked: storage.checked,
          unreadable: storage.unreadable,
          conflicts: storage.conflicts,
        },
      });
      saveFile('diagnostics.json', `${JSON.stringify(report, null, 2)}\n`, 'json');
      notify({ tone: 'ok', text: 'Diagnostics saved. They contain no channel or video details.' });
    } catch {
      notify({ tone: 'error', text: 'The diagnostics could not be saved. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card
        title="Reading a real channel"
        action={
          <Badge tone={readiness.liveReadAllowed ? 'ok' : 'warn'}>
            {readiness.liveReadAllowed ? 'Ready' : 'NOT VERIFIED'}
          </Badge>
        }
      >
        <p className="text-ink-mute">
          Reaching a Studio tab is not the same as being allowed to read an account. Every check
          below must pass before a real channel can be read.
        </p>
        <p className="mt-2 font-mono text-[11px] text-ink-mute">
          Version {chrome.runtime.getManifest().version}, build {__BUILD_ID__}
        </p>
      </Card>
      {problem && (
        <Card title="No check could be made" action={<Badge tone="danger">Reload needed</Badge>}>
          <p role="alert" className="text-ink-mute">
            {sentence(PROBLEM_TEXT[problem])}
          </p>
        </Card>
      )}
      <Checks title="Browser connection" group="browser" checks={readiness.checks} />
      <Checks title="Page evidence" group="evidence" checks={readiness.checks} />
      <Checks title="Account and authorization" group="access" checks={readiness.checks} />
      <Facts title="Chrome permissions" facts={chromePermissions(connection)} />
      <Facts title="What this build can do on a real channel" facts={capabilities(FEATURES)} />
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void refresh()}>Check again</Button>
        <Button disabled={busy} onClick={() => void save()}>
          Save diagnostics
        </Button>
      </div>
    </>
  );
}

const FACT_TONE: Record<(Capability | ChromePermission)['status'], Tone> = {
  Available: 'ok',
  Granted: 'ok',
  Blocked: 'danger',
  Off: 'neutral',
  'Not built': 'neutral',
  'User-reported': 'info',
  'Not verified': 'warn',
  'Not checked': 'neutral',
  'Not requested': 'neutral',
};

function Facts({
  title,
  facts,
}: {
  title: string;
  facts: readonly (Capability | ChromePermission)[];
}) {
  return (
    <Card title={title}>
      <ul className="flex flex-col gap-2.5">
        {facts.map(({ label, status, why }) => (
          <li key={label} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium">{label}</p>
              <p className="text-xs break-words text-ink-mute">{why}</p>
            </div>
            <Badge tone={FACT_TONE[status]}>{status}</Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Checks({
  title,
  group,
  checks,
}: {
  title: string;
  group: ReadinessCheck['group'];
  checks: readonly ReadinessCheck[];
}) {
  return (
    <Card title={title}>
      <ul className="flex flex-col gap-2.5">
        {checks
          .filter((check) => check.group === group)
          .map(({ id, label, status, detail }) => (
            <li key={id} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{label}</p>
                <p className="text-xs break-words text-ink-mute">{detail}</p>
              </div>
              <Badge tone={TONE[status]}>{STATUS_TEXT[status]}</Badge>
            </li>
          ))}
      </ul>
    </Card>
  );
}
