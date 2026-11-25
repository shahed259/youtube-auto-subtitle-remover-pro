/** The only request the content script answers. Dependency-free: see core/domain/ids.ts. */
export const READ_CONTEXT = { type: 'content.readContext' } as const;

/** Raised when the answer changes shape. */
export const CONTENT_PROTOCOL = 2;

export function isReadContextRequest(message: unknown): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === READ_CONTEXT.type
  );
}
