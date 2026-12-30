import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalBoolean, OptionalString, requiredString } from './rpc-param-primitives'

export const BOT_CHATS_CLOSE_MAX_IDS = 500

/** Close one or more of a bot's side chats without deleting history. */
export const BotChatsClose = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    /** The bot by id or name, resolved by the host from its roster alone. */
    bot: OptionalString,
    callerSessionId: OptionalString,
    chatIds: z.array(requiredString('Missing chat id')).min(1).max(BOT_CHATS_CLOSE_MAX_IDS),
    /** Force-close chats that currently have a live agent or unsettled active work. */
    force: OptionalBoolean
  })
)

export type BotChatsCloseParams = z.infer<typeof BotChatsClose>

export type BotChatCloseStatus =
  | 'closed'
  | 'already_closed'
  | 'refused_home'
  | 'refused_active'
  | 'refused_group'
  | 'not_found'
  | 'failed'

export type BotChatCloseEntry = {
  chatId: string
  sessionId: string | null
  title: string | null
  status: BotChatCloseStatus
  reason?: string
}

export type BotChatsCloseResult = {
  bot: string
  results: BotChatCloseEntry[]
  summary: {
    total: number
    closed: number
    alreadyClosed: number
    refused: number
    notFound: number
    failed: number
  }
}
