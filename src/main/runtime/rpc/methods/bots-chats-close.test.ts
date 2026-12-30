import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOT_CHAT_ID_PREFIX } from '../../../../shared/bots/bot-chat-row'
import type { OrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import { testOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address-test-fixture'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  asRuntime,
  asStub,
  attachChat,
  BG_TASK_CHAT,
  botLoc,
  HOME,
  HOME_FOLDER_ID,
  makeBot,
  NO_TASK_CHAT,
  TASK_CHAT
} from '../../../bots/bot-finished-chat-close.test-fixture'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { sessionTabPlaceCheck } from '../../orchestration/mailbox/routing/structured-session-mail-address'
import type { RpcContext } from '../core'
import { BOT_CHATS_METHODS, readBotChats } from './bots-chats'
import { BOT_CHATS_CLOSE_METHOD } from './bots-chats-close'

const OTHER_BOT_FOLDER_ID = 'fw-other-bot-9999'
const OTHER_BOT_CHAT = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2999')
const GROUP_MEMBER_CHAT = 'bot-group-member-9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2777'
const LOOK_SESSION = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2888')

describe('bots.chats.close RPC', () => {
  let rig: QueuedMessageTestRig | undefined
  let db: OrchestrationDb | undefined
  let tmpDir: string | undefined

  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    await rig?.dispose()
    db?.close()
    void (tmpDir && rmSync(tmpDir, { recursive: true, force: true }))
    rig = db = tmpDir = undefined
  })

  async function setup() {
    tmpDir = mkdtempSync(join(tmpdir(), 'orca-bot-chats-close-'))
    const d = (db = new OrchestrationDb(join(tmpDir, 'orchestration.db')))
    const r = (rig = await createQueuedMessageTestRig({
      sessionId: TASK_CHAT,
      location: botLoc(),
      restartable: true
    }))
    setStructuredAgentSessionHost(r.host)
    await eventually(() =>
      expect(r.host.collaboratorsForTests().sessions.get(TASK_CHAT)?.child?.phase).toBe('ready')
    )
    await r.host.setSessionTabVisibility(TASK_CHAT, true)
    await r.store.setUserConversationName(TASK_CHAT, 'Fix login bug', 'rename')

    expect(await attachChat(r.host, HOME, 'thread-home')).toMatchObject({ ok: true })
    await r.host.setSessionTabVisibility(HOME, true)

    expect(await attachChat(r.host, BG_TASK_CHAT, 'thread-bg')).toMatchObject({ ok: true })
    await r.host.setSessionTabVisibility(BG_TASK_CHAT, true)
    await r.store.setUserConversationName(BG_TASK_CHAT, 'Refactor cache', 'rename')

    expect(await attachChat(r.host, NO_TASK_CHAT, 'thread-no-task')).toMatchObject({ ok: true })
    await r.host.setSessionTabVisibility(NO_TASK_CHAT, true)

    const bot = makeBot(HOME)
    const otherBot = {
      ...makeBot(OTHER_BOT_CHAT),
      id: 'bot-other',
      name: 'Other Bot',
      folder: 'other-bot',
      folderWorkspaceId: OTHER_BOT_FOLDER_ID
    }
    const lookSessions = new Set<string>([LOOK_SESSION])

    const runtime = asRuntime({
      ensureStructuredAgentSessionHost: async () => {},
      bots: { list: () => [bot, otherBot], assertEnabled: () => {} },
      requireStore: () => ({
        getFolderWorkspaces: () => [
          { id: HOME_FOLDER_ID, folderPath: '/tmp/bots/finish-bot' },
          { id: OTHER_BOT_FOLDER_ID, folderPath: '/tmp/bots/other-bot' }
        ],
        getBots: () => [bot, otherBot],
        getBotsIncludingPending: () => [bot, otherBot]
      }),
      chatTabPeople: () => ['owner'],
      chatTabPersonOf: () => 'owner' as const,
      closeChatTabs: async () => ({ hostList: true }),
      captureStructuredAgentSessionPresentation: () => ({ raw: null, saved: [] }),
      currentLocalStructuredSessionPresentation: () => null,
      retireStructuredAgentSessionTabFromSnapshot: vi.fn(),
      removeCapturedStructuredSessionSavedTabs: vi.fn(),
      publishStructuredAgentSessionTab: async ({ sessionId: sid }: { sessionId: string }) => {
        await r.host.setSessionTabVisibility(sid, true)
      },
      focusLaunchedChatInHostWindow: vi.fn(),
      getExistingOrchestrationDb: () => d,
      getOrchestrationDb: () => d,
      listAutomations: () => [],
      lookAround: {
        botOfLook: (id: string) => (lookSessions.has(id) ? bot.id : null),
        botOfTidyUp: () => null
      }
    })

    const ctx = asStub<RpcContext>({ runtime, callerScope: { kind: 'host' } })
    const openMethod = BOT_CHATS_METHODS.find((m) => m.name === 'bots.chats.open')!

    const closeChats = (params: {
      bot?: string
      chatIds: string[]
      force?: boolean
      callerSessionId?: string
    }) => BOT_CHATS_CLOSE_METHOD.handler(params, ctx)

    const expectTabPlace = (
      id: OrcaSessionId,
      place: ReturnType<ReturnType<typeof sessionTabPlaceCheck>>
    ) => expect(sessionTabPlaceCheck(readAgentSessionRecordStore()!)(id)).toBe(place)

    return { rig: r, db: d, bot, otherBot, runtime, ctx, openMethod, closeChats, expectTabPlace }
  }

  it('closes a single idle side chat without deleting history, hides it from bot chats, and allows reopening', async () => {
    const { bot, runtime, ctx, openMethod, closeChats, expectTabPlace } = await setup()

    const res = await closeChats({
      bot: bot.name,
      chatIds: [`${BOT_CHAT_ID_PREFIX}${TASK_CHAT}`]
    })

    expect(res).toEqual({
      bot: bot.name,
      results: [
        {
          chatId: TASK_CHAT,
          sessionId: TASK_CHAT,
          title: 'Fix login bug',
          status: 'closed'
        }
      ],
      summary: { total: 1, closed: 1, alreadyClosed: 0, refused: 0, notFound: 0, failed: 0 }
    })

    expectTabPlace(TASK_CHAT, 'closed')
    // Hidden from default `orca bot chats`, still visible in `orca bot chats --all` with closed=true.
    const openRows = await readBotChats(runtime, bot, null, false)
    expect(openRows.map((row) => row.id)).not.toContain(TASK_CHAT)
    const allRows = await readBotChats(runtime, bot, null, true)
    expect(allRows.find((row) => row.id === TASK_CHAT)).toMatchObject({
      id: TASK_CHAT,
      title: 'Fix login bug',
      closed: true
    })

    // Reopenable via `bots.chats.open` with history & title intact.
    expect(
      await openMethod.handler({ bot: bot.name, chatId: TASK_CHAT, focus: false }, ctx)
    ).toMatchObject({ sessionId: TASK_CHAT, title: 'Fix login bug' })
    expectTabPlace(TASK_CHAT, 'tab')
    const reopenedRows = await readBotChats(runtime, bot, null, false)
    expect(reopenedRows.map((row) => row.id)).toContain(TASK_CHAT)
  })

  it('skips already-closed chats idempotently with status already_closed', async () => {
    const { bot, closeChats } = await setup()

    const first = await closeChats({ bot: bot.name, chatIds: [TASK_CHAT] })
    expect(first.results[0]).toMatchObject({ chatId: TASK_CHAT, status: 'closed' })

    const second = await closeChats({ bot: bot.name, chatIds: [TASK_CHAT] })
    expect(second).toEqual({
      bot: bot.name,
      results: [
        {
          chatId: TASK_CHAT,
          sessionId: TASK_CHAT,
          title: 'Fix login bug',
          status: 'already_closed'
        }
      ],
      summary: { total: 1, closed: 0, alreadyClosed: 1, refused: 0, notFound: 0, failed: 0 }
    })
  })

  it('refuses closing Home Chat even with --force and recommends orca bot new-chat', async () => {
    const { bot, closeChats, expectTabPlace } = await setup()

    for (const force of [false, true]) {
      const res = await closeChats({ bot: bot.name, chatIds: [HOME], force })
      expect(res.results).toHaveLength(1)
      expect(res.results[0]).toMatchObject({
        chatId: HOME,
        sessionId: HOME,
        status: 'refused_home'
      })
      expect(res.results[0].reason).toContain('orca bot new-chat')
      expect(res.summary).toEqual({
        total: 1,
        closed: 0,
        alreadyClosed: 0,
        refused: 1,
        notFound: 0,
        failed: 0
      })
      expectTabPlace(HOME, 'tab')
    }
  })

  it('refuses closing a chat with a live running turn by default and allows it with --force', async () => {
    const { rig: r, bot, closeChats, expectTabPlace } = await setup()

    // Start an in-progress turn on TASK_CHAT so work.working === true.
    await r.workingSend({ fence: r.store.getRecord(TASK_CHAT)!.lease.runtimeFence })

    const refused = await closeChats({ bot: bot.name, chatIds: [TASK_CHAT] })
    expect(refused.results[0]).toMatchObject({
      chatId: TASK_CHAT,
      sessionId: TASK_CHAT,
      status: 'refused_active'
    })
    expect(refused.results[0].reason).toContain('--force')
    expect(refused.summary.refused).toBe(1)
    expectTabPlace(TASK_CHAT, 'tab')

    // Explicit --force closes it while preserving the durable record.
    const forced = await closeChats({ bot: bot.name, chatIds: [TASK_CHAT], force: true })
    expect(forced.results[0]).toMatchObject({
      chatId: TASK_CHAT,
      sessionId: TASK_CHAT,
      status: 'closed'
    })
    expectTabPlace(TASK_CHAT, 'closed')
    expect(readAgentSessionRecordStore()?.getRecord(TASK_CHAT)?.conversationName).toBe(
      'Fix login bug'
    )
  })

  it('refuses closing a chat with unsettled active runs by default and allows it with --force', async () => {
    const { db: d, bot, closeChats, expectTabPlace } = await setup()

    const run = d.createRun({
      objective: 'worker',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorOrcaSessionId: TASK_CHAT
    })
    const task = d.createTask({ runId: run.id, spec: 'in-flight work' })
    d.createDispatchContext({
      taskId: task.id,
      assigneeHandle: 'term_w1',
      creator: { kind: 'system' },
      maxDepth: 5
    })

    const refused = await closeChats({ bot: bot.name, chatIds: [TASK_CHAT] })
    expect(refused.results[0]).toMatchObject({
      chatId: TASK_CHAT,
      status: 'refused_active'
    })
    expect(refused.results[0].reason).toContain('active or unsettled run')
    expect(refused.results[0].reason).toContain('--force')
    expectTabPlace(TASK_CHAT, 'tab')

    const forced = await closeChats({ bot: bot.name, chatIds: [TASK_CHAT], force: true })
    expect(forced.results[0]).toMatchObject({
      chatId: TASK_CHAT,
      status: 'closed'
    })
    expectTabPlace(TASK_CHAT, 'closed')
  })

  it('handles batch close with mixed open, duplicate, already_closed, home, other-bot, and invalid IDs', async () => {
    const { rig: r, bot, closeChats, expectTabPlace } = await setup()

    // Attach a chat in another bot's folder to verify cross-bot isolation.
    expect(
      await attachChat(
        r.host,
        OTHER_BOT_CHAT,
        'thread-other',
        botLoc(folderWorkspaceKey(OTHER_BOT_FOLDER_ID))
      )
    ).toMatchObject({ ok: true })
    await r.host.setSessionTabVisibility(OTHER_BOT_CHAT, true)

    // Pre-close NO_TASK_CHAT so it reports already_closed in the batch.
    await closeChats({ bot: bot.name, chatIds: [NO_TASK_CHAT] })

    const res = await closeChats({
      bot: bot.name,
      chatIds: [
        `${BOT_CHAT_ID_PREFIX}${TASK_CHAT}`,
        TASK_CHAT, // duplicate after stripping chat: prefix
        BG_TASK_CHAT,
        NO_TASK_CHAT,
        HOME,
        OTHER_BOT_CHAT,
        'not-a-valid-chat-id'
      ]
    })

    expect(res.results.map((entry) => [entry.chatId, entry.status])).toEqual([
      [TASK_CHAT, 'closed'],
      [BG_TASK_CHAT, 'closed'],
      [NO_TASK_CHAT, 'already_closed'],
      [HOME, 'refused_home'],
      [OTHER_BOT_CHAT, 'not_found'],
      ['not-a-valid-chat-id', 'not_found']
    ])
    expect(res.summary).toEqual({
      total: 6,
      closed: 2,
      alreadyClosed: 1,
      refused: 1,
      notFound: 2,
      failed: 0
    })
    expectTabPlace(TASK_CHAT, 'closed')
    expectTabPlace(BG_TASK_CHAT, 'closed')
    expectTabPlace(HOME, 'tab')
    expectTabPlace(OTHER_BOT_CHAT, 'tab')
  })

  it('refuses closing group room member sessions and rejects calls from look-around runs', async () => {
    const { bot, closeChats } = await setup()

    const groupRes = await closeChats({ bot: bot.name, chatIds: [GROUP_MEMBER_CHAT], force: true })
    expect(groupRes.results[0]).toMatchObject({
      chatId: GROUP_MEMBER_CHAT,
      status: 'refused_group'
    })

    await expect(
      closeChats({ bot: bot.name, chatIds: [TASK_CHAT], callerSessionId: LOOK_SESSION })
    ).rejects.toThrow(LOOK_AROUND_REFUSAL)
  })
})
