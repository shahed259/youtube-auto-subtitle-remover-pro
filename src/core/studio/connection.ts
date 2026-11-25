import { StudioContextSchema } from '@/core/domain/studio-context';
import { z } from '@/core/zod';

/** How far the extension gets towards a Studio tab. Says nothing about access to a channel. */
export const StudioConnectionSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('no-studio-tab') }),
  /** A Studio tab is open in front, but it was loaded before the extension was. */
  z.strictObject({ state: z.literal('no-answer') }),
  z.strictObject({ state: z.literal('unreadable') }),
  z.strictObject({ state: z.literal('page-detected'), context: StudioContextSchema }),
]);
export type StudioConnection = z.infer<typeof StudioConnectionSchema>;
