// Doubao runs all concurrent sessions' shell tools inside one shared `doubao --type=service` process.
// Publish each ACP session's caller token under `<DOUBAO_HOME>/orca-sessions/<providerSessionId>.json`.
import { randomBytes } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PublishSharedToolProcessSessionEnv } from '../runtime/agent-session/environment/shared-tool-process-session-env'
import {
  SHARED_TOOL_PROCESS_BOT_FIELD,
  SHARED_TOOL_PROCESS_SESSION_ID_PATTERN
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { defaultDoubaoDataDir, DOUBAO_SESSION_ENV_DIR } from '../../shared/doubao/doubao-data-dir'

const SESSION_ID_RE = new RegExp(`^${SHARED_TOOL_PROCESS_SESSION_ID_PATTERN}$`)
const BOT_MARK = SHARED_TOOL_PROCESS_BOT_FIELD
const fileQueues = new Map<string, Promise<unknown>>()
const owners = new Map<string, symbol>()

function inSessionFileTurn<T>(file: string, work: () => Promise<T>): Promise<T> {
  const previous = fileQueues.get(file) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(work)
  const settled = next.finally(() => {
    if (fileQueues.get(file) === settled) {
      fileQueues.delete(file)
    }
  })
  fileQueues.set(file, settled)
  return next
}

async function writeStaged(file: string, values: Readonly<Record<string, string | null>>) {
  const staged = `${file}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(staged, JSON.stringify(values), { mode: 0o600 })
  await rename(staged, file)
}

export const publishDoubaoSessionToolEnv: PublishSharedToolProcessSessionEnv = async ({
  env,
  providerSessionId,
  values,
  live,
  mustReach
}) => {
  if (!SESSION_ID_RE.test(providerSessionId)) {
    throw new Error('Doubao named its session with characters Orca does not write to a file name')
  }
  const home = env.DOUBAO_HOME?.trim() || defaultDoubaoDataDir(homedir(), env)
  const dir = join(home, DOUBAO_SESSION_ENV_DIR)
  const file = join(dir, `${providerSessionId}.json`)
  const publication = Symbol(providerSessionId)
  await inSessionFileTurn(file, async () => {
    if (!live()) {
      return
    }
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeStaged(file, mustReach ? { ...values, [BOT_MARK]: '1' } : values)
    owners.set(file, publication)
  })
  return () =>
    inSessionFileTurn(file, async () => {
      if (owners.get(file) !== publication) {
        return
      }
      owners.delete(file)
      // A bot's shell that outlives its chat must still be refused, not run as the owner.
      await (mustReach ? writeStaged(file, { [BOT_MARK]: '1' }) : rm(file, { force: true }))
    })
}
