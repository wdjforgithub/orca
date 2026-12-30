import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { Identifier, SessionId } from './structured-agent-session-identifiers'

export const TraeControlParams = lazyZodSchema(() => {
  const id = Identifier('Invalid TRAE id')
  const text = z
    .string()
    .max(100_000)
    .refine((value) => value.trim().length > 0)
  return z.discriminatedUnion('action', [
    z.strictObject({ sessionId: SessionId, action: z.literal('queue'), cursor: id.optional() }),
    z.strictObject({ sessionId: SessionId, action: z.literal('add'), text }),
    z.strictObject({ sessionId: SessionId, action: z.literal('update'), id, text }),
    z.strictObject({ sessionId: SessionId, action: z.literal('delete'), id }),
    z.strictObject({
      sessionId: SessionId,
      action: z.literal('reorder'),
      ids: z
        .array(id)
        .min(1)
        .max(1000)
        .refine((ids) => new Set(ids).size === ids.length)
    }),
    z.strictObject({ sessionId: SessionId, action: z.literal('background') }),
    z.strictObject({ sessionId: SessionId, action: z.literal('tasks') }),
    z.strictObject({ sessionId: SessionId, action: z.literal('stop'), id })
  ])
})
export type TraeControl = z.infer<typeof TraeControlParams>
