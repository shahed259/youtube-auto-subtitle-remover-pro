import { useAppStore } from '@/sidepanel/store/app-store';
import { Button } from './ui';

export const DEMO_SIZE = 2_500;

export function LoadDemoButton({ disabled = false }: { disabled?: boolean }) {
  const run = useAppStore((s) => s.run);
  const pending = useAppStore((s) => s.pending);
  const stopped = useAppStore((s) => s.status?.settings.emergencyStop ?? true);
  const loading = pending === 'demo.load';

  return (
    <Button
      tone="primary"
      disabled={disabled || loading || stopped}
      onClick={() => void run({ type: 'demo.load', count: DEMO_SIZE }, 'Demo data loaded.')}
    >
      {loading ? 'Loading…' : 'Load demo data'}
    </Button>
  );
}
