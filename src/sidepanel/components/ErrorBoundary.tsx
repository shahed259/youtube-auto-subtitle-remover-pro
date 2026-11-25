import { Component, type ReactNode } from 'react';
import { toAppError } from '@/core/domain/errors';
import { sendCommand } from '@/core/messaging/client';
import { Button } from './ui';

interface Props {
  where: string;
  children: ReactNode;
  fallback?: ReactNode;
}

/** Keeps one broken screen from blanking the panel, and puts the reason into Activity. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error('Unknown failure') };
  }

  override componentDidCatch(error: unknown): void {
    const { name, message } = error instanceof Error ? error : new Error(String(error));
    sendCommand({
      type: 'panel.reportError',
      where: this.props.where.slice(0, 40),
      name: name.slice(0, 80),
      message: message.slice(0, 300),
    }).catch(() => undefined); // Nothing left to tell it to.
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    const { code, message } = toAppError(error);
    return (
      <div role="alert" className="flex flex-col items-start gap-3 p-3.5">
        <div>
          <h2 className="text-sm font-semibold">This screen could not be shown</h2>
          <p className="mt-1 text-ink-mute">
            {code === 'INTERNAL'
              ? 'Something unexpected happened. Your saved data was not changed.'
              : message}
          </p>
        </div>
        <Button onClick={() => this.setState({ error: null })}>Try again</Button>
      </div>
    );
  }
}
