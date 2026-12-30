import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { DOUBAO_HISTORY_ID, doubaoHistoryDir } from '#shared/doubao/doubao-data-dir'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { getOptionalPositiveIntegerValueFlag } from '../orchestration/numeric-flags'
import { RuntimeClientError } from '../runtime/connection/types'

async function readDoubao({ client, cwd }: HandlerContext, args: string[]): Promise<unknown> {
  if (client.isRemote) {
    throw new RuntimeClientError('invalid_argument', 'Run this command directly on the Orca host.')
  }
  const output = await runProcess({
    program: 'doubao',
    args,
    cwd,
    env: { ...process.env, DOUBAO_CLI_NO_UPDATE_CHECK: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeoutMs: 30_000,
    maxOutputBytes: 32 * 1024 * 1024
  })
  if (output.code !== 0 || output.timedOut || output.stdoutTruncated) {
    throw new RuntimeClientError(
      'runtime_unavailable',
      'Doubao history unavailable. Check login, working directory and session ID. Output is limited to 32 MiB.'
    )
  }
  try {
    return JSON.parse(output.stdout)
  } catch {
    throw new RuntimeClientError('runtime_unavailable', 'Doubao returned invalid JSON.')
  }
}

// Keep only prompt and response text. An import never reads the private provider store.
export function doubaoSnapshot(rows: unknown, cwd: string): string {
  const lines = [JSON.stringify({ type: 'session', cwd })]
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (typeof row?.query !== 'string' || typeof row?.response !== 'string') {
        throw new RuntimeClientError('invalid_argument', 'Unexpected Doubao export format.')
      }
      lines.push(JSON.stringify({ query: row.query, response: row.response }))
    }
  }
  if (lines.length === 1) {
    throw new RuntimeClientError('invalid_argument', 'Expected a non-empty Doubao export.')
  }
  return `${lines.join('\n')}\n`
}

export const DOUBAO_HISTORY_HANDLERS: Record<string, CommandHandler> = {
  'agent doubao history': async (ctx) => {
    const limit = getOptionalPositiveIntegerValueFlag(ctx.flags, 'limit') ?? 50
    const cursor = getOptionalStringFlag(ctx.flags, 'cursor')
    const result = await readDoubao(ctx, [
      '--list',
      '--json',
      '--limit',
      String(limit),
      ...(cursor ? ['--cursor', cursor] : [])
    ])
    // Only expose listing metadata and pagination, regardless of future provider fields.
    const fields = [
      'ok',
      'result',
      'type',
      'count',
      'sessions',
      'session_id',
      'title',
      'updated_at',
      'cwd',
      'next_cursor',
      'has_more'
    ]
    console.log(JSON.stringify(result, fields, 2))
  },
  'agent doubao import': async (ctx) => {
    const id = getRequiredStringFlag(ctx.flags, 'id')
    if (!DOUBAO_HISTORY_ID.test(id)) {
      throw new RuntimeClientError('invalid_argument', 'Invalid Doubao session ID.')
    }
    const content = doubaoSnapshot(await readDoubao(ctx, ['--export', id]), ctx.cwd)
    const dir = doubaoHistoryDir(homedir())
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const tmp = join(dir, `${randomUUID()}.tmp`)
    try {
      await writeFile(tmp, content, { flag: 'wx', mode: 0o600 })
      await rename(tmp, join(dir, `${id}.jsonl`))
    } finally {
      await rm(tmp, { force: true })
    }
    console.log(
      ctx.json
        ? JSON.stringify({ result: { id, cwd: ctx.cwd } })
        : `Imported ${id} into Session History.`
    )
  }
}
