import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  ORCA_AGENT_SESSION_TOOL_TOKEN_ENV,
  SHARED_TOOL_PROCESS_BOT_FIELD,
  SHARED_TOOL_PROCESS_SESSION_ID_PATTERN
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  defaultDoubaoDataDir,
  DOUBAO_CONVERSATION_ID_ENV,
  DOUBAO_SESSION_ENV_DIR
} from '../../shared/doubao/doubao-data-dir'
import { RuntimeClientError } from './connection/types'

const SESSION_ID_RE = new RegExp(`^${SHARED_TOOL_PROCESS_SESSION_ID_PATTERN}$`)

function errnoCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function parseDoubaoAcpSessionIdValue(value: unknown): string | null {
  const trimmed = readNonEmptyString(value)
  if (!trimmed) {
    return null
  }
  if (trimmed.startsWith('"')) {
    return readNonEmptyString(safeJson(trimmed))
  }
  return trimmed
}

/** Resolves a Doubao `MCP_VM_CONVERSATION_ID` to its ACP session UUID via `db_storage.json`. */
async function resolveDoubaoProviderSessionId(
  doubaoHome: string,
  conversationId: string
): Promise<{ sessionId: string | null; permissionErrorCode?: string }> {
  const loginRoot = join(doubaoHome, 'doubao-cli-pc-login')
  let entries: string[]
  try {
    entries = await readdir(loginRoot)
  } catch (error: unknown) {
    const code = errnoCode(error)
    return code === 'EPERM' || code === 'EACCES'
      ? { sessionId: null, permissionErrorCode: code }
      : { sessionId: null }
  }
  let permissionErrorCode: string | undefined
  for (const entry of entries) {
    let raw: string
    try {
      raw = await readFile(join(loginRoot, entry, 'db_storage.json'), 'utf-8')
    } catch (error: unknown) {
      const code = errnoCode(error)
      if ((code === 'EPERM' || code === 'EACCES') && !permissionErrorCode) {
        permissionErrorCode = code
      }
      continue
    }
    const parsed = safeJson(raw)
    const values = isRecord(parsed) && isRecord(parsed.values) ? parsed.values : null
    if (!values) {
      continue
    }
    const direct = parseDoubaoAcpSessionIdValue(values[`acp:conversation:${conversationId}`])
    if (direct && SESSION_ID_RE.test(direct)) {
      return { sessionId: direct }
    }
    for (const [key, value] of Object.entries(values)) {
      if (!key.startsWith('acp:session:') || typeof value !== 'string') {
        continue
      }
      const record = safeJson(value)
      if (
        isRecord(record) &&
        record.conversationId === conversationId &&
        typeof record.id === 'string' &&
        SESSION_ID_RE.test(record.id)
      ) {
        return { sessionId: record.id }
      }
    }
  }
  return { sessionId: null, ...(permissionErrorCode ? { permissionErrorCode } : {}) }
}

/** Reads an Orca-published Doubao session token using `MCP_VM_CONVERSATION_ID`. */
export async function readDoubaoSharedSession(
  env: NodeJS.ProcessEnv,
  required: boolean,
  readRequiredFile: (path: string) => Promise<{ token: string; record: Record<string, unknown> }>
): Promise<{ token: string; record: Record<string, unknown> } | null> {
  const conversationId = env[DOUBAO_CONVERSATION_ID_ENV]?.trim()
  if (!conversationId || !SESSION_ID_RE.test(conversationId)) {
    if (required) {
      throw new RuntimeClientError(
        'session_tool_caller_missing',
        'Orca could not identify which shared chat session ran this command (missing session id), so it ran nothing.'
      )
    }
    return null
  }
  const doubaoHome = env.DOUBAO_HOME?.trim() || defaultDoubaoDataDir(homedir(), env)
  const resolved = await resolveDoubaoProviderSessionId(doubaoHome, conversationId)
  if (!resolved.sessionId) {
    if (required) {
      if (resolved.permissionErrorCode) {
        throw new RuntimeClientError(
          'session_tool_caller_unreadable',
          `Orca could not read this session's caller identity file (${resolved.permissionErrorCode}, likely blocked by the agent sandbox), so it ran nothing. Re-run with BypassSandbox: true or outside the sandbox.`
        )
      }
      throw new RuntimeClientError(
        'session_tool_caller_missing',
        'This command ran inside a shared Orca chat without a readable session identity file (the chat may have ended), so it ran nothing. Start a new chat and try again.'
      )
    }
    return null
  }
  const filePath = join(doubaoHome, DOUBAO_SESSION_ENV_DIR, `${resolved.sessionId}.json`)
  if (required) {
    return readRequiredFile(filePath)
  }
  // When `doubao --type=service` started outside Orca, only adopt if Orca published this session.
  const raw = await readFile(filePath, 'utf-8').catch(() => null)
  if (!raw) {
    return null
  }
  const published = safeJson(raw)
  if (!isRecord(published)) {
    return null
  }
  const fileToken = readNonEmptyString(published[ORCA_AGENT_SESSION_TOOL_TOKEN_ENV])
  if (!fileToken) {
    if (published[SHARED_TOOL_PROCESS_BOT_FIELD] === '1') {
      throw new RuntimeClientError(
        'session_tool_caller_missing',
        "This bot's tool ran without its Orca identity (its chat closed, or Orca's plugin stopped serving it), so it ran nothing. Start a new chat with the bot."
      )
    }
    return null
  }
  return { token: fileToken, record: published }
}
