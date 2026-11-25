import { useState, type ReactNode } from 'react';
import { Button } from '@/sidepanel/components/ui';

export const FILE =
  'w-full text-xs text-ink-mute file:mr-2 file:cursor-pointer file:rounded-lg file:bg-navy-700 file:px-3 file:py-1.5 file:font-semibold file:text-ink hover:file:bg-navy-600';
export const FIELD = 'h-8 rounded-lg border border-navy-600 bg-navy-800 px-2 text-xs';

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-2 text-xs">
      <span className="min-w-0">{label}</span>
      {children}
    </label>
  );
}

export function Tick({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-start gap-2 text-xs">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-violet-500"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  const entries = Object.entries(options) as [T, string][];
  return (
    <Row label={label}>
      <select
        value={value}
        onChange={(event) => {
          const next = entries.find(([option]) => option === event.target.value);
          if (next) onChange(next[0]);
        }}
        className={`${FIELD} max-w-[60%] min-w-0`}
      >
        {entries.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </Row>
  );
}

/**
 * The only way to a file: what it will contain is shown, every statement has to be ticked, and then it
 * can be saved. Give it a `key` that changes with the content, so a tick never outlives what was read.
 */
export function Review({
  title,
  statements,
  saveLabel,
  onSave,
  onCancel,
  children,
}: {
  title: string;
  statements: readonly string[];
  saveLabel: string;
  onSave: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-violet-500/40 p-2.5 text-xs"
    >
      <h3 className="font-semibold">{title}</h3>
      {children}
      {statements.map((statement) => (
        <Tick
          key={statement}
          checked={ticked.has(statement)}
          onChange={(checked) => {
            const next = new Set(ticked);
            if (checked) next.add(statement);
            else next.delete(statement);
            setTicked(next);
          }}
        >
          {statement}
        </Tick>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button onClick={onCancel}>Go back</Button>
        <Button tone="primary" disabled={ticked.size < statements.length} onClick={onSave}>
          {saveLabel}
        </Button>
      </div>
    </section>
  );
}

/** Text exactly as it will be in the file. */
export function Exact({ label, text }: { label: string; text: string }) {
  return (
    <pre
      tabIndex={0}
      aria-label={label}
      role="group"
      className="max-h-64 overflow-auto rounded-lg bg-navy-900 p-2 text-[11px] break-words whitespace-pre-wrap"
    >
      {text}
    </pre>
  );
}
