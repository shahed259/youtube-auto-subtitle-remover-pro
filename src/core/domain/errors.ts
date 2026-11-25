import { z } from '@/core/zod';

export const ErrorCodeSchema = z.enum([
  'INVALID_MESSAGE',
  'FORBIDDEN_SENDER',
  'EMERGENCY_STOP',
  'STUDIO_UNAVAILABLE',
  'BUSY',
  'NOT_FOUND',
  'INVALID_STATE',
  'CHANNEL_LOCKED',
  'CHANNEL_UNCONFIRMED',
  'FEATURE_DISABLED',
  'WRITE_NOT_AUTHORIZED',
  'STORAGE',
  'STORAGE_FULL',
  'DATA_DAMAGED',
  'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export class AppError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
  }
}

/** Dexie wraps the browser's own error. */
function innerName(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('inner' in error)) return '';
  const { inner } = error;
  return typeof inner === 'object' && inner !== null && 'name' in inner ? String(inner.name) : '';
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const name = error instanceof Error ? error.name : '';
  const inner = innerName(error);
  if (name === 'QuotaExceededError' || inner === 'QuotaExceededError') {
    return new AppError('STORAGE_FULL', 'This device is out of space. Free some, then try again.', {
      cause: error,
    });
  }
  if (name === 'ZodError' || name === '$ZodError') {
    return new AppError('DATA_DAMAGED', 'Saved data could not be read. See Diagnostics.', {
      cause: error,
    });
  }
  if (/Dexie|Database|Quota|Transaction|Abort|Constraint|BulkError/.test(name)) {
    return new AppError('STORAGE', 'Local storage operation failed.', { cause: error });
  }
  return new AppError('INTERNAL', 'Unexpected internal error.', { cause: error });
}
