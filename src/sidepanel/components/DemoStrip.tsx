import { useLiveQuery } from 'dexie-react-hooks';
import { FlaskConical } from 'lucide-react';
import { reads } from '@/sidepanel/data';

/** Always visible while demo data is loaded, so it cannot be mistaken for a real channel. */
export function DemoStrip() {
  const channels = useLiveQuery(() => reads.inventory.channels());
  if (!channels?.some((channel) => channel.source === 'mock')) return null;

  return (
    <p className="flex items-center gap-2 border-t border-warn/25 bg-warn/10 px-3.5 py-1.5 text-[11px] font-medium text-warn">
      <FlaskConical aria-hidden size={13} className="shrink-0" />
      Demo data. Invented videos, nothing from YouTube.
    </p>
  );
}
