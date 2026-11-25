const SENSITIVE_KEY = /pass|secret|token|cookie|session|auth|credential|sapisid|email/i;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const BEARER = /\b(?:Bearer\s+|ya29\.)[\w.~+/-]+=*/gi;
const REDACTED = '[redacted]';
const MAX_STRING = 500;
const MAX_DEPTH = 4;
const MAX_ITEMS = 50;

/** Patterns are slow on very long text, and only the start is kept anyway. */
const MAX_SCAN = 2_000;

function redactString(value: string): string {
  const clean = value.slice(0, MAX_SCAN).replace(BEARER, REDACTED).replace(EMAIL, REDACTED);
  return clean.length > MAX_STRING ? `${clean.slice(0, MAX_STRING)}…` : clean;
}

function redactValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) return { name: value.name, message: redactString(value.message) };
  if (typeof value !== 'object') return `[${typeof value}]`;
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ITEMS).map((item) => redactValue(item, depth + 1));
  }
  return redactRecord(value as Record<string, unknown>, depth + 1);
}

/** Last line of defence: nothing secret-looking is persisted even if passed by mistake. */
export function redactRecord(record: Record<string, unknown>, depth = 0): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record)
      .slice(0, MAX_ITEMS)
      .map(([key, value]) => [key, SENSITIVE_KEY.test(key) ? REDACTED : redactValue(value, depth)]),
  );
}
