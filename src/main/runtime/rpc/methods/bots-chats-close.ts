// `bots.chats.close`: close one or more bot side chats without deleting conversation history.
import type { Bot } from '../../../../shared/bot-types'
import { BOT_CHAT_ID_PREFIX } from '../../../../shared/bots/bot-chat-row'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { botHomeOfSession } from '../../../../shared/bots/bot-home-of'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import { isOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import {
  BotChatsClose,
  type BotChatCloseEntry,
  type BotChatCloseStatus,
  type BotChatsCloseResult
} from '../../../../shared/rpc-contract/bots-chats-close-params'
import { isBotBackgroundRun } from '../../../bots/bot-background-run-records'
import { hasQueuedRecoverableSubmission } from '../../../bots/bot-finished-chat-eligibility'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { readSideChatRuns } from '../../../bots/bot-side-chat-active-runs'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionCloseWork } from '../../../native-chat/agent-session-wire/termination/structured-agent-session-close-work'
import { closeStructuredAgentSessionChild } from '../../agent-session/lifecycle/structured-agent-session-close'
import type { OrcaRuntimeService } from '../../orca-runtime'
import {
  canonicalOrcaSessionId,
  createChatOrcaSessionIdResolver
} from '../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import {
  conversationRecordReader,
  readAgentSessionRecordStore,
  resolveLineageRunningSession
} from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { structuredSessionMailReach } from '../../orchestration/mailbox/routing/structured-session-mail-address'
import { defineMethod, InvalidArgumentError, notShared } from '../core'
import { namedOrCallerBot } from './bots-caller-bot'

export function normalizeBotChatId(raw: string): string {
  const trimmed = raw.trim()
  return trimmed.startsWith(BOT_CHAT_ID_PREFIX)
    ? trimmed.slice(BOT_CHAT_ID_PREFIX.length).trim()
    : trimmed
}

export function dedupeBotChatIds(rawIds: readonly string[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const raw of rawIds) {
    const id = normalizeBotChatId(raw)
    if (id && !seen.has(id)) {
      seen.add(id)
      normalized.push(id)
    }
  }
  return normalized
}

function botNamed(runtime: OrcaRuntimeService, selector: string): Bot {
  runtime.bots.assertEnabled()
  const key = selector.toLowerCase()
  const bot = runtime.bots
    .list()
    .find((entry) => entry.id === selector || entry.name.toLowerCase() === key)
  if (!bot) {
    throw new InvalidArgumentError(`No bot named ${selector}`)
  }
  return bot
}

function closeEntry(
  chatId: string,
  status: BotChatCloseStatus,
  sessionId: string | null = null,
  title: string | null = null,
  reason?: string
): BotChatCloseEntry {
  return { chatId, sessionId, title, status, ...(reason ? { reason } : {}) }
}

async function closeOneBotChat(
  runtime: OrcaRuntimeService,
  host: StructuredAgentSessionHost,
  bot: Bot,
  chatId: string,
  force: boolean
): Promise<BotChatCloseEntry> {
  const notFound = () =>
    closeEntry(
      chatId,
      'not_found',
      null,
      null,
      `${bot.name} has no chat ${chatId}. \`orca bot chats --bot ${bot.name} --all\` lists them.`
    )

  if (isBotGroupMemberSession(chatId)) {
    return closeEntry(
      chatId,
      'refused_group',
      null,
      null,
      `Cannot close group room session (${chatId}).`
    )
  }
  if (!isOrcaSessionId(chatId)) {
    return notFound()
  }
  const store = readAgentSessionRecordStore() ?? conversationRecordReader(host.deps.store)
  const record = store.getRecord(chatId)
  if (!record) {
    return notFound()
  }
  const resolved = resolveLineageRunningSession(store, chatId)
  if (resolved.kind === 'other-host') {
    return closeEntry(
      chatId,
      'failed',
      null,
      record.conversationName ?? null,
      `Chat ${chatId} runs on another host.`
    )
  }
  if (resolved.kind !== 'here') {
    return notFound()
  }
  const { record: live, sessionId } = resolved
  if (
    !isOrcaSessionId(sessionId) ||
    !botOfHomeWorkspace([bot], live.location.workspaceId) ||
    isBotBackgroundRun(runtime.lookAround, live)
  ) {
    return notFound()
  }
  const title = live.conversationName ?? null
  const rootOf = createChatOrcaSessionIdResolver(store)
  const rootId = canonicalOrcaSessionId(sessionId, store)

  // Home Chat can never be closed here, even with --force; use `orca bot new-chat` instead.
  if (
    botHomeOfSession(bot, rootId, rootOf) !== null ||
    botHomeOfSession(bot, sessionId, rootOf) !== null
  ) {
    return closeEntry(
      chatId,
      'refused_home',
      sessionId,
      title,
      `Cannot close ${bot.name}'s Home Chat (${chatId}). Use \`orca bot new-chat\` to start a new Home Chat instead.`
    )
  }

  if (isBotGroupMemberSession(sessionId) || isBotGroupMemberSession(rootId)) {
    return closeEntry(
      chatId,
      'refused_group',
      sessionId,
      title,
      `Cannot close group room session (${chatId}).`
    )
  }

  const db = runtime.getExistingOrchestrationDb
    ? runtime.getExistingOrchestrationDb()
    : runtime.getOrchestrationDb()
  const reach = structuredSessionMailReach(store, live, db)
  if (reach.kind === 'ended') {
    return closeEntry(chatId, 'already_closed', sessionId, title)
  }
  if (reach.kind !== 'reachable') {
    const reason =
      reach.kind === 'other-host'
        ? `Chat ${chatId} runs on another host.`
        : `Chat ${chatId} could not be verified: ${reach.reason}`
    return closeEntry(chatId, 'failed', sessionId, title, reason)
  }

  if (!force) {
    const refusedActive = (detail: string) =>
      closeEntry(
        chatId,
        'refused_active',
        sessionId,
        title,
        `Chat ${chatId} ${detail}. Pass --force to close it anyway.`
      )
    const fromIds = [...new Set([rootId, sessionId])]
    const activeRuns = readSideChatRuns(db, fromIds, false)
    if (activeRuns.runIds.length > 0) {
      return refusedActive(`still has ${activeRuns.runIds.length} active or unsettled run(s)`)
    }
    if (host.reads.agentStarting(sessionId) || host.reads.startWindingDown(sessionId)) {
      return refusedActive('has an agent currently starting')
    }
    if (await hasQueuedRecoverableSubmission(host, sessionId)) {
      return refusedActive('has queued input waiting to run')
    }

    let observedWorkState: StructuredAgentSessionCloseWork['state'] | null = null
    const outcome = await closeStructuredAgentSessionChild(sessionId, {
      runtime,
      closesHeldTab: true,
      admitClose: (work) => {
        observedWorkState = work.state
        return work.state === 'idle'
      }
    })
    if (outcome.stopped) {
      return closeEntry(chatId, 'closed', sessionId, title)
    }
    if (observedWorkState === 'busy') {
      return refusedActive('has a live running agent or active turn')
    }
    if (observedWorkState === 'unknown') {
      return refusedActive('is not confirmed idle (live or unverifiable session state)')
    }
    return closeEntry(
      chatId,
      'failed',
      sessionId,
      title,
      outcome.reason ?? `Could not close chat ${chatId}.`
    )
  }

  const outcome = await closeStructuredAgentSessionChild(sessionId, {
    runtime,
    closesHeldTab: true
  })
  return outcome.stopped
    ? closeEntry(chatId, 'closed', sessionId, title)
    : closeEntry(
        chatId,
        'failed',
        sessionId,
        title,
        outcome.reason ?? `Could not close chat ${chatId}.`
      )
}

export function summarizeBotChatsClose(
  results: readonly BotChatCloseEntry[]
): BotChatsCloseResult['summary'] {
  const summary = {
    total: results.length,
    closed: 0,
    alreadyClosed: 0,
    refused: 0,
    notFound: 0,
    failed: 0
  }
  for (const entry of results) {
    if (entry.status === 'closed') {
      summary.closed += 1
    } else if (entry.status === 'already_closed') {
      summary.alreadyClosed += 1
    } else if (entry.status === 'not_found') {
      summary.notFound += 1
    } else if (entry.status === 'failed') {
      summary.failed += 1
    } else {
      summary.refused += 1
    }
  }
  return summary
}

/** Closes one or more bot side chats without deleting history; closed chats remain in `--all` and reopen via `bots.chats.open`. */
export const BOT_CHATS_CLOSE_METHOD = defineMethod({
  name: 'bots.chats.close',
  ...notShared('workspace'),
  params: BotChatsClose,
  handler: async (params, context): Promise<BotChatsCloseResult> => {
    const { runtime } = context
    const { bot, caller } = params.bot
      ? { bot: botNamed(runtime, params.bot), caller: undefined }
      : namedOrCallerBot(params, context)
    const asking =
      caller ?? (context.pairedDeviceId === undefined ? params.callerSessionId : undefined)
    if (asking && runtime.lookAround?.botOfLook(asking)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }

    const chatIds = dedupeBotChatIds(params.chatIds)
    if (chatIds.length === 0) {
      throw new InvalidArgumentError('Missing <chat-id>')
    }

    await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
    const host = getStructuredAgentSessionHost()
    if (!host) {
      throw new InvalidArgumentError(
        'The structured agent-session host is not available; no chats were closed.'
      )
    }
    if (host.deps.store.readOnly) {
      throw new InvalidArgumentError(
        'The structured agent-session store is read-only; no chats were closed.'
      )
    }

    const force = params.force === true
    const results: BotChatCloseEntry[] = []
    for (const chatId of chatIds) {
      results.push(await closeOneBotChat(runtime, host, bot, chatId, force))
    }

    return { bot: bot.name, results, summary: summarizeBotChatsClose(results) }
  }
})
