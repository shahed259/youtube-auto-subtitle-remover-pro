import { Eye, FileDown, LayoutGrid, ListChecks, ListVideo, type LucideIcon } from 'lucide-react';
import { useAppStore, type View } from '@/sidepanel/store/app-store';

const ITEMS: { view: View; label: string; Icon: LucideIcon }[] = [
  { view: 'overview', label: 'Overview', Icon: LayoutGrid },
  { view: 'videos', label: 'Videos', Icon: ListVideo },
  { view: 'review', label: 'Review', Icon: Eye },
  { view: 'jobs', label: 'Jobs', Icon: ListChecks },
  { view: 'reports', label: 'Reports', Icon: FileDown },
];

export function Nav() {
  const current = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);

  return (
    <nav aria-label="Main" className="grid grid-cols-5 border-t border-navy-700/70 bg-navy-900">
      {ITEMS.map(({ view, label, Icon }) => {
        const active = view === current;
        return (
          <button
            key={view}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => setView(view)}
            className={`flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors focus-visible:-outline-offset-2 ${active ? 'text-violet-300' : 'text-ink-mute hover:text-ink'}`}
          >
            <Icon aria-hidden size={17} strokeWidth={active ? 2.25 : 1.75} />
            {label}
          </button>
        );
      })}
    </nav>
  );
}
