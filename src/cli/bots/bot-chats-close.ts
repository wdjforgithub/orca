import { readFileSync } from 'node:fs'
import { BOT_CHAT_ID_PREFIX } from '../../shared/bots/bot-chat-row'
import {
  BOT_CHATS_CLOSE_MAX_IDS,
  type BotChatCloseEntry,
  type BotChatsCloseResult
} from '../../shared/rpc-contract/bots-chats-close-params'
import { decodeInputText, readStdin } from '../arguments/flag-or-stdin-payload'
import { getOptionalStringFlag, getRepeatedStringFlag } from '../arguments/flags'
import { callerChat } from '../automations/automation-caller-chat'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'

function normalizeChatId(raw: string): string {
  const trimmed = raw.trim()
  return trimmed.startsWith(BOT_CHAT_ID_PREFIX)
    ? trimmed.slice(BOT_CHAT_ID_PREFIX.length).trim()
    : trimmed
}

/** Splits chat IDs from newline-, space-, or comma-separated text, ignoring `#` comments. */
export function parseBotChatIdList(text: string): string[] {
  const ids: string[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line) {
      continue
    }
    for (const token of line.split(/[\s,]+/)) {
      const normalized = normalizeChatId(token)
      if (normalized) {
        ids.push(normalized)
      }
    }
  }
  return ids
}

function readChatIdsFromFile(filePath: string): string[] {
  try {
    const raw = readFileSync(filePath)
    return parseBotChatIdList(decodeInputText(raw, filePath))
  } catch (error) {
    if (error instanceof RuntimeClientError) {
      throw error
    }
    const detail = error instanceof Error ? error.message : String(error)
    throw new RuntimeClientError('invalid_argument', `Could not read --file ${filePath}: ${detail}`)
  }
}

export async function collectBotChatCloseIds(
  flags: Map<string, string | boolean>,
  stdinReader: (label: string) => Promise<string> = readStdin
): Promise<string[]> {
  const fileFlag = getOptionalStringFlag(flags, 'file')
  const useStdin = flags.has('stdin')
  if (useStdin && fileFlag === '-') {
    throw new RuntimeClientError('invalid_argument', 'Use either --stdin or --file -, not both')
  }

  const collected: string[] = []
  for (const raw of getRepeatedStringFlag(flags, 'chat')) {
    const normalized = normalizeChatId(raw)
    if (normalized) {
      collected.push(normalized)
    }
  }
  if (fileFlag === '-') {
    collected.push(...parseBotChatIdList(await stdinReader('chat IDs')))
  } else if (fileFlag !== undefined) {
    collected.push(...readChatIdsFromFile(fileFlag))
  }
  if (useStdin) {
    collected.push(...parseBotChatIdList(await stdinReader('chat IDs')))
  }

  const deduped = [...new Set(collected)]
  if (deduped.length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Missing <chat-id> (pass one or more chat IDs, --file <path|->, or --stdin)'
    )
  }
  if (deduped.length > BOT_CHATS_CLOSE_MAX_IDS) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Too many chat IDs (${deduped.length}); pass at most ${BOT_CHATS_CLOSE_MAX_IDS} per command.`
    )
  }
  return deduped
}

function formatEntryLabel(entry: BotChatCloseEntry): string {
  const id = `${BOT_CHAT_ID_PREFIX}${entry.chatId}`
  return entry.title ? `${JSON.stringify(entry.title)} (${id})` : id
}

function formatEntryLine(entry: BotChatCloseEntry, bot: string): string {
  const label = formatEntryLabel(entry)
  switch (entry.status) {
    case 'closed':
      return `Closed ${label} in ${bot}.`
    case 'already_closed':
      return `Already closed: ${label} in ${bot}.`
    case 'refused_home':
    case 'refused_active':
    case 'refused_group':
      return `Refused: ${entry.reason ?? label}`
    case 'not_found':
      return `Not found: ${entry.reason ?? label}`
    case 'failed':
      return `Failed: ${entry.reason ?? label}`
  }
}

export function formatBotChatsClose(result: BotChatsCloseResult): string {
  if (result.results.length === 1) {
    return formatEntryLine(result.results[0], result.bot)
  }
  const lines = result.results.map((entry) => formatEntryLine(entry, result.bot))
  const { closed, alreadyClosed, refused, notFound, failed } = result.summary
  const parts = (
    [
      [closed, 'closed'],
      [alreadyClosed, 'already closed'],
      [refused, 'refused'],
      [notFound, 'not found'],
      [failed, 'failed']
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}`)
  lines.push(`Summary (${result.bot}): ${parts.join(', ') || '0 processed'}.`)
  return lines.join('\n')
}

export function hasBotChatsCloseFailure(result: BotChatsCloseResult): boolean {
  return result.summary.refused + result.summary.notFound + result.summary.failed > 0
}

export const BOT_CHATS_CLOSE_HANDLERS: Record<string, CommandHandler> = {
  'bot chats close': async ({ flags, client, json }) => {
    const chatIds = await collectBotChatCloseIds(flags)
    const bot = getOptionalStringFlag(flags, 'bot')
    const force = flags.has('force')
    const result = await callBots<BotChatsCloseResult>(client, 'bots.chats.close', {
      ...callerChat(),
      ...(bot ? { bot } : {}),
      chatIds,
      ...(force ? { force: true } : {})
    })
    printResult(result, json, (value) => formatBotChatsClose(value))
    if (hasBotChatsCloseFailure(result.result)) {
      process.exitCode = 1
    }
  }
}
