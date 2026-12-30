import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type {
  BotChatsCloseParams,
  BotChatsCloseResult
} from '../../shared/rpc-contract/bots-chats-close-params'
import { getRuntimeMetadataPath } from '../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { runCliMain } from '../cli-main'
import { collectBotChatCloseIds, formatBotChatsClose, parseBotChatIdList } from './bot-chats-close'

describe('bot-chats-close helpers', () => {
  it('parses newline-, space-, and comma-separated chat IDs while stripping comments and chat: prefix', () => {
    const text = [
      '# Branch chats to clean up',
      'chat:orca_session_id:aaa  orca_session_id:bbb, chat:orca_session_id:ccc',
      '',
      '  orca_session_id:ddd # inline comment'
    ].join('\n')

    expect(parseBotChatIdList(text)).toEqual([
      'orca_session_id:aaa',
      'orca_session_id:bbb',
      'orca_session_id:ccc',
      'orca_session_id:ddd'
    ])
  })

  it('reads --stdin and rejects combining --stdin with --file -', async () => {
    const ids = await collectBotChatCloseIds(
      new Map<string, string | boolean>([['stdin', true]]),
      async () => 'chat:orca_session_id:111\norca_session_id:222\norca_session_id:111\n'
    )
    expect(ids).toEqual(['orca_session_id:111', 'orca_session_id:222'])

    await expect(
      collectBotChatCloseIds(
        new Map<string, string | boolean>([
          ['stdin', true],
          ['file', '-']
        ]),
        async () => 'orca_session_id:111\n'
      )
    ).rejects.toThrow('Use either --stdin or --file -, not both')
  })

  it('formats single and batch close results cleanly', () => {
    const single: BotChatsCloseResult = {
      bot: 'ranger',
      results: [
        {
          chatId: 'orca_session_id:111',
          sessionId: 'orca_session_id:111',
          title: 'Fix auth',
          status: 'closed'
        }
      ],
      summary: { total: 1, closed: 1, alreadyClosed: 0, refused: 0, notFound: 0, failed: 0 }
    }
    expect(formatBotChatsClose(single)).toBe(
      'Closed "Fix auth" (chat:orca_session_id:111) in ranger.'
    )

    const batch: BotChatsCloseResult = {
      bot: 'ranger',
      results: [
        {
          chatId: 'orca_session_id:111',
          sessionId: 'orca_session_id:111',
          title: 'Fix auth',
          status: 'closed'
        },
        {
          chatId: 'orca_session_id:222',
          sessionId: 'orca_session_id:222',
          title: null,
          status: 'already_closed'
        },
        {
          chatId: 'orca_session_id:home',
          sessionId: 'orca_session_id:home',
          title: 'Home Chat',
          status: 'refused_home',
          reason: "Cannot close ranger's Home Chat (orca_session_id:home). Use `orca bot new-chat`."
        }
      ],
      summary: { total: 3, closed: 1, alreadyClosed: 1, refused: 1, notFound: 0, failed: 0 }
    }
    const text = formatBotChatsClose(batch)
    expect(text).toContain('Closed "Fix auth" (chat:orca_session_id:111) in ranger.')
    expect(text).toContain('Already closed: chat:orca_session_id:222 in ranger.')
    expect(text).toContain('Refused: Cannot close ranger')
    expect(text).toContain('Summary (ranger): 1 closed, 1 already closed, 1 refused.')
  })
})

describe('orca bot chats close CLI', () => {
  it('supports positional batch IDs, --file, --force, --json, and sets exitCode 1 on partial refusals', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'orca-bot-chats-close-cli-'))
    const windows = process.platform === 'win32'
    const endpoint = windows
      ? `\\\\.\\pipe\\orca-bot-chats-close-${randomUUID()}`
      : join(profile, 'runtime.sock')
    const runtimeId = 'bot-chats-close-test-runtime'
    const receivedCalls: BotChatsCloseParams[] = []
    let nextResponse: BotChatsCloseResult = {
      bot: 'ranger',
      results: [],
      summary: { total: 0, closed: 0, alreadyClosed: 0, refused: 0, notFound: 0, failed: 0 }
    }

    const server = createServer((socket) => {
      socket.setEncoding('utf8')
      let input = ''
      socket.on('data', (chunk: string) => {
        input += chunk
        if (!input.endsWith('\n')) {
          return
        }
        const request: { id: string; method: string; params?: BotChatsCloseParams } =
          JSON.parse(input)
        const meta = { id: request.id, _meta: { runtimeId } }
        if (request.method === 'bots.chats.close' && request.params) {
          receivedCalls.push(request.params)
          socket.end(`${JSON.stringify({ ...meta, ok: true, result: nextResponse })}\n`)
          return
        }
        socket.end(
          `${JSON.stringify({ ...meta, ok: false, error: { code: 'not_found', message: 'unexpected method' } })}\n`
        )
      })
    })

    const originalExitCode = process.exitCode
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubEnv('ORCA_USER_DATA_PATH', profile)
    vi.stubEnv('ORCA_SESSION_TOOL_TOKEN', undefined)
    vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined)

    try {
      server.listen(endpoint)
      await once(server, 'listening')
      await writeFile(
        getRuntimeMetadataPath(profile),
        JSON.stringify({
          runtimeId,
          pid: process.pid,
          authToken: 'fixture',
          startedAt: 1,
          transports: [{ kind: windows ? 'named-pipe' : 'unix', endpoint }]
        }),
        { mode: 0o600 }
      )

      const runJson = async (...args: string[]) => {
        process.exitCode = undefined
        await runCliMain(
          ['bot', 'chats', 'close', '--bot', 'ranger', '--environment', 'local', '--json', ...args],
          profile
        )
        return {
          exitCode: process.exitCode ?? 0,
          payload: JSON.parse(output.mock.lastCall![0])
        }
      }

      // 1. Missing IDs fails with invalid_argument before RPC.
      const missing = await runJson()
      expect(missing.exitCode).toBe(1)
      expect(missing.payload).toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
      expect(receivedCalls).toHaveLength(0)

      // 2. Multiple positional IDs + dedupe + --force.
      nextResponse = {
        bot: 'ranger',
        results: [
          {
            chatId: 'orca_session_id:a',
            sessionId: 'orca_session_id:a',
            title: 'Chat A',
            status: 'closed'
          },
          {
            chatId: 'orca_session_id:b',
            sessionId: 'orca_session_id:b',
            title: null,
            status: 'already_closed'
          }
        ],
        summary: { total: 2, closed: 1, alreadyClosed: 1, refused: 0, notFound: 0, failed: 0 }
      }
      const batch = await runJson(
        'chat:orca_session_id:a',
        'orca_session_id:b',
        'orca_session_id:a',
        '--force'
      )
      expect(batch.exitCode).toBe(0)
      expect(receivedCalls.at(-1)).toMatchObject({
        bot: 'ranger',
        chatIds: ['orca_session_id:a', 'orca_session_id:b'],
        force: true
      })
      expect(batch.payload).toMatchObject({ ok: true, result: nextResponse })

      // 3. --file reading batch IDs + partial refusal sets exitCode 1 while outputting full JSON.
      const listFile = join(profile, 'ids.txt')
      await writeFile(listFile, '# stale chats\nchat:orca_session_id:home\norca_session_id:c\n')
      nextResponse = {
        bot: 'ranger',
        results: [
          {
            chatId: 'orca_session_id:home',
            sessionId: 'orca_session_id:home',
            title: 'Home',
            status: 'refused_home',
            reason: "Cannot close ranger's Home Chat."
          },
          {
            chatId: 'orca_session_id:c',
            sessionId: 'orca_session_id:c',
            title: 'Chat C',
            status: 'closed'
          }
        ],
        summary: { total: 2, closed: 1, alreadyClosed: 0, refused: 1, notFound: 0, failed: 0 }
      }
      const fromFile = await runJson('--file', listFile)
      expect(fromFile.exitCode).toBe(1)
      expect(receivedCalls.at(-1)).toMatchObject({
        bot: 'ranger',
        chatIds: ['orca_session_id:home', 'orca_session_id:c']
      })
      expect(receivedCalls.at(-1)?.force).toBeUndefined()
      expect(fromFile.payload).toMatchObject({ ok: true, result: nextResponse })
    } finally {
      process.exitCode = originalExitCode
      output.mockRestore()
      vi.unstubAllEnvs()
      server.close()
      await rm(profile, { recursive: true, force: true })
    }
  })
})
