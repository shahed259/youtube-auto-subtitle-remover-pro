import type { ButtonHTMLAttributes, ReactNode } from 'react';

const BUTTON = {
  primary: 'bg-violet-600 text-white hover:bg-violet-500 disabled:bg-navy-700',
  secondary: 'bg-navy-700 text-ink hover:bg-navy-600',
  danger: 'bg-danger/10 text-danger hover:bg-danger/20',
} as const;

export function Button({
  tone = 'secondary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof BUTTON }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:text-ink-mute ${BUTTON[tone]} ${className}`}
      {...props}
    />
  );
}

export function Card({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-navy-700/70 bg-navy-850 p-3.5">
      <div className="mb-2.5 flex min-h-6 items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const BADGE = {
  neutral: 'bg-navy-700 text-ink-soft',
  violet: 'bg-violet-500/15 text-violet-300',
  info: 'bg-mark-manual/15 text-sky-300',
  ok: 'bg-ok/12 text-ok',
  warn: 'bg-warn/12 text-warn',
  danger: 'bg-danger/12 text-danger',
} as const;
export type Tone = keyof typeof BADGE;

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${BADGE[tone]}`}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-sm font-semibold">{title}</p>
      <p className="max-w-[34ch] text-ink-mute">{text}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
