import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { FEATURES } from '@/core/flags';
import type { StudioContext } from '@/core/domain/studio-context';
import {
  CONNECTION_TEXT,
  connectionState,
  PROBLEM_TEXT,
  sentence,
  type CheckProblem,
  type StudioConnection,
} from '@/core/studio/connection';
import { ADDRESS_KIND, addressKindOf, routeOf } from '@/core/studio/registry';
import { useAppStore } from '@/sidepanel/store/app-store';
import { Badge, Button, Card, type Tone } from './ui';

/** Detecting a page and knowing whose channel it is are shown as different things, always. */
export function StudioCard() {
  const connection = useAppStore((s) => s.connection);
  const problem = useAppStore((s) => s.connectionProblem);
  const refresh = useAppStore((s) => s.refreshStudio);
  const setView = useAppStore((s) => s.setView);

  return (
    <Card
      title="YouTube Studio"
      action={
        <button
          type="button"
          aria-label="Check YouTube Studio connection"
          onClick={() => void refresh()}
          className="rounded-md p-1.5 text-ink-mute transition-colors hover:bg-navy-700 hover:text-ink"
        >
          <RefreshCw aria-hidden size={14} />
        </button>
      }
    >
      <div className="flex flex-col gap-2.5">
        <ConnectionRow connection={connection} problem={problem} />
        {connection?.address && <Page address={connection.address} />}
        <Row
          label="Channel identity"
          badge="NOT VERIFIED"
          tone="warn"
          text="A page address does not show which account is signed in or what it may do."
        />
        <Row
          label="Subtitle reading"
          badge={FEATURES.liveStudioRead ? 'On' : 'Off'}
          tone="neutral"
          text="Nothing on the page is read or changed."
        />
      </div>
      <Button className="mt-3" onClick={() => setView('diagnostics')}>
        Open diagnostics
      </Button>
    </Card>
  );
}

function ConnectionRow({
  connection,
  problem,
}: {
  connection: StudioConnection | null;
  problem: CheckProblem | null;
}) {
  if (!connection) {
    return (
      <Row
        label="Connection"
        badge={problem ? 'Not connected' : 'Checking'}
        tone={problem ? 'warn' : 'neutral'}
        text={problem ? sentence(PROBLEM_TEXT[problem]) : 'Looking for a YouTube Studio tab.'}
      />
    );
  }
  const state = connectionState(connection);
  const connected = state === 'connected';
  return (
    <Row
      label="Connection"
      badge={connected ? 'Connected' : 'Not connected'}
      tone={connected ? 'ok' : 'warn'}
      text={sentence(CONNECTION_TEXT[state])}
    />
  );
}

function Page({ address }: { address: StudioContext }) {
  // Off by default, so a screenshot of this panel does not name a channel or video.
  const [shown, setShown] = useState(false);
  const id = address.channelId ?? address.videoId;
  const route = routeOf(address);
  const kind = ADDRESS_KIND[addressKindOf(address)];

  return (
    <div className="flex flex-col gap-1.5">
      <Row
        label="Page"
        badge="Address only"
        tone="neutral"
        text={`${kind}${route ? `: ${route}` : ''}. What the page shows is not verified.`}
      />
      {id && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Button aria-expanded={shown} onClick={() => setShown(!shown)}>
            {shown ? 'Hide ID' : 'Show ID in address'}
          </Button>
          {shown && <span className="font-mono break-all text-ink-soft">{id}</span>}
        </div>
      )}
    </div>
  );
}

function Row({
  label,
  badge,
  tone,
  text,
}: {
  label: string;
  badge: string;
  tone: Tone;
  text: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="font-medium">{label}</p>
        <p className="text-xs break-words text-ink-mute">{text}</p>
      </div>
      <Badge tone={tone}>{badge}</Badge>
    </div>
  );
}
