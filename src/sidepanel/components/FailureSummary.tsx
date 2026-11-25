import { useLiveQuery } from 'dexie-react-hooks';
import { GUIDANCE, type ItemErrorCode } from '@/core/domain/item-error';
import type { Video } from '@/core/domain/models';
import { reads } from '@/sidepanel/data';
import { formatCount, formatTime, plural } from '@/sidepanel/format';
import { Badge, Card, type Tone } from './ui';

const SHOWN = 25;
const RETRY: Record<'likely' | 'unlikely' | 'never', { text: string; tone: Tone }> = {
  likely: { text: 'Worth retrying', tone: 'ok' },
  unlikely: { text: 'Retrying rarely helps', tone: 'warn' },
  never: { text: 'Do not retry', tone: 'danger' },
};

/** Videos whose latest inspection failed, grouped by cause, with what to do about each. */
export function FailureSummary({ channelId, demo }: { channelId: string; demo: boolean }) {
  const failed = useLiveQuery(() => reads.inventory.failedVideos(channelId), [channelId]);
  if (!failed || failed.length === 0) return null;

  const groups = new Map<ItemErrorCode, Video[]>();
  for (const video of failed) {
    const code = video.auditError?.code ?? 'INTERNAL';
    groups.set(code, [...(groups.get(code) ?? []), video]);
  }

  return (
    <Card title={`${plural(failed.length, 'video')} could not be inspected`}>
      <div className="flex flex-col gap-4">
        {[...groups].map(([code, videos]) => (
          <Group key={code} code={code} videos={videos} demo={demo} />
        ))}
      </div>
    </Card>
  );
}

function Group({ code, videos, demo }: { code: ItemErrorCode; videos: Video[]; demo: boolean }) {
  const { title, action, retry } = GUIDANCE[code];
  const outlook = RETRY[retry];

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {title}, {formatCount(videos.length)}
        </h3>
        <Badge tone={outlook.tone}>{outlook.text}</Badge>
      </div>
      <p className="mt-1 text-xs text-ink-mute">{action}</p>
      {demo && retry !== 'likely' && (
        <p className="mt-1 text-xs text-warn">
          In the demo these videos are built to fail every time. Retrying gives the same result.
        </p>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-medium text-violet-300">
          Show {plural(videos.length, 'video')}
        </summary>
        <ul className="mt-2 flex flex-col gap-2">
          {videos.slice(0, SHOWN).map(({ videoId, title: name, auditError }) => (
            <li key={videoId}>
              <p className="truncate text-xs font-medium">{name}</p>
              <p className="font-mono text-[11px] break-all text-ink-mute">{videoId}</p>
              {auditError && (
                <p className="text-[11px] text-ink-mute">
                  {auditError.message} Tried {plural(auditError.attempts, 'time')}, last{' '}
                  {formatTime(auditError.at)}.
                </p>
              )}
            </li>
          ))}
        </ul>
        {videos.length > SHOWN && (
          <p className="mt-2 text-xs text-ink-mute">
            And {formatCount(videos.length - SHOWN)} more in the failed videos report.
          </p>
        )}
      </details>
    </section>
  );
}
