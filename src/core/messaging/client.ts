import { AppError } from '@/core/domain/errors';
import { ResponseSchema, ResultSchemas, type Command, type CommandResult } from './protocol';

/** Sends a command to the service worker and validates what comes back. */
export async function sendCommand<C extends Command>(
  command: C,
): Promise<CommandResult<C['type']>> {
  const raw: unknown = await chrome.runtime.sendMessage(command);
  const response = ResponseSchema.safeParse(raw);
  if (!response.success) throw new AppError('INTERNAL', 'Malformed response from service worker.');
  if (!response.data.ok) throw new AppError(response.data.error.code, response.data.error.message);

  const result = ResultSchemas[command.type].safeParse(response.data.data);
  if (!result.success) throw new AppError('INTERNAL', 'Unexpected response from service worker.');
  return result.data as CommandResult<C['type']>;
}
