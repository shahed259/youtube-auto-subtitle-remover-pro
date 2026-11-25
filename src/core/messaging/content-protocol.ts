/** The only request the content script answers. Dependency-free: see core/domain/ids.ts. */
export const READ_CONTEXT = { type: 'content.readContext' } as const;

export function isReadContextRequest(message: unknown): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === READ_CONTEXT.type
  );
}
