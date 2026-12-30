import { homedir } from 'node:os'
import path from 'node:path'
import { runProcess } from '@orca/process-host'

export const DEFAULT_BYTEDCLI_TIMEOUT_MS = 15_000
export const DEFAULT_BYTEDCLI_MAX_BUFFER_BYTES = 4 * 1024 * 1024
export const DEFAULT_BYTEDCLI_CONCURRENCY = 2
const MISSING_BINARY_COOLDOWN_MS = 60_000

export type BytedCliErrorKind =
  | 'not_installed'
  | 'auth_required'
  | 'not_found'
  | 'timeout'
  | 'aborted'
  | 'invalid_json'
  | 'command_failed'

export class BytedCliError extends Error {
  constructor(
    readonly kind: BytedCliErrorKind,
    message: string,
    readonly stderr?: string,
    readonly stdout?: string
  ) {
    super(message)
    this.name = 'BytedCliError'
  }
}

export type BytedCliExecOptions = {
  input?: string
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
  binary?: string
}

export type BytedCliRawRunner = (
  binary: string,
  args: readonly string[],
  options: {
    input?: string
    cwd?: string
    timeoutMs: number
    maxBuffer: number
    env: NodeJS.ProcessEnv
    signal?: AbortSignal
  }
) => Promise<{ stdout: string; stderr: string }>

type QueuedSlot = {
  resolve: () => void
  reject: (error: Error) => void
  onAbort?: () => void
  signal?: AbortSignal
}

let activeSlots = 0
let maxConcurrency = DEFAULT_BYTEDCLI_CONCURRENCY
const waitQueue: QueuedSlot[] = []
let missingBinaryUntil = 0

function acquireSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new BytedCliError('aborted', 'bytedcli request aborted'))
  }
  if (activeSlots < maxConcurrency) {
    activeSlots += 1
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    const slot: QueuedSlot = { resolve, reject, signal }
    if (signal) {
      const onAbort = () => {
        const index = waitQueue.indexOf(slot)
        if (index !== -1) {
          waitQueue.splice(index, 1)
        }
        reject(new BytedCliError('aborted', 'bytedcli request aborted'))
      }
      slot.onAbort = onAbort
      signal.addEventListener('abort', onAbort, { once: true })
    }
    waitQueue.push(slot)
  })
}

function releaseSlot(): void {
  activeSlots = Math.max(0, activeSlots - 1)
  while (activeSlots < maxConcurrency && waitQueue.length > 0) {
    const next = waitQueue.shift()!
    if (next.signal && next.onAbort) {
      next.signal.removeEventListener('abort', next.onAbort)
    }
    if (next.signal?.aborted) {
      next.reject(new BytedCliError('aborted', 'bytedcli request aborted'))
      continue
    }
    activeSlots += 1
    next.resolve()
    return
  }
}

function buildBytedCliEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (process.platform === 'win32') {
    return { ...baseEnv }
  }
  const existingPath = baseEnv.PATH ?? ''
  const parts = existingPath.split(path.delimiter).filter(Boolean)
  const home = baseEnv.HOME || homedir()
  const extraDirs = [path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
  for (const dir of extraDirs) {
    if (dir && !parts.includes(dir)) {
      parts.push(dir)
    }
  }
  return {
    ...baseEnv,
    PATH: parts.join(path.delimiter)
  }
}

const defaultRunner: BytedCliRawRunner = async (binary, args, options) => {
  const result = await runProcess({
    program: binary,
    args,
    input: options.input,
    cwd: options.cwd,
    timeoutMs: options.timeoutMs,
    maxOutputBytes: options.maxBuffer,
    env: options.env,
    signal: options.signal
  })
  if (result.timedOut) {
    throw new BytedCliError('timeout', 'bytedcli command timed out', result.stderr, result.stdout)
  }
  if (options.signal?.aborted) {
    throw new BytedCliError('aborted', 'bytedcli request aborted', result.stderr, result.stdout)
  }
  if (result.code !== 0) {
    throw Object.assign(
      new Error(result.stderr.trim() || `bytedcli exited with code ${result.code ?? 'null'}`),
      {
        code: result.code !== null ? String(result.code) : '',
        signal: result.signal ?? '',
        stdout: result.stdout,
        stderr: result.stderr
      }
    )
  }
  return {
    stdout: result.stdout,
    stderr: result.stderr
  }
}

let activeRunner: BytedCliRawRunner = defaultRunner

/** Test seam to inject a mock CLI runner or tune concurrency without touching real binaries. */
export function setBytedCliExecTestHooks(hooks: {
  runner?: BytedCliRawRunner | null
  maxConcurrency?: number
  resetState?: boolean
}): void {
  if (hooks.runner !== undefined) {
    activeRunner = hooks.runner ?? defaultRunner
  }
  if (hooks.maxConcurrency !== undefined) {
    maxConcurrency = Math.max(1, hooks.maxConcurrency)
  }
  if (hooks.resetState) {
    missingBinaryUntil = 0
  }
}

function readExecErrorField(
  error: unknown,
  field: 'code' | 'stdout' | 'stderr' | 'signal'
): string {
  if (typeof error !== 'object' || error === null || !(field in error)) {
    return ''
  }
  const value = (error as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : ''
}

function isKilledByTimeout(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const rec = error as { killed?: unknown; code?: unknown; signal?: unknown; message?: unknown }
  if (rec.code === 'ETIMEDOUT') {
    return true
  }
  if (rec.killed === true && (rec.signal === 'SIGTERM' || rec.signal === 'SIGKILL')) {
    return true
  }
  return typeof rec.message === 'string' && /\btimed out\b/i.test(rec.message)
}

export function classifyBytedCliError(error: unknown, signal?: AbortSignal): BytedCliError {
  if (error instanceof BytedCliError) {
    return error
  }
  const code = readExecErrorField(error, 'code')
  const stdout = readExecErrorField(error, 'stdout')
  const stderr = readExecErrorField(error, 'stderr')
  const message = error instanceof Error ? error.message : String(error)

  if (
    signal?.aborted ||
    (error instanceof Error && error.name === 'AbortError') ||
    code === 'ABORT_ERR'
  ) {
    return new BytedCliError('aborted', 'bytedcli request aborted', stderr, stdout)
  }
  if (code === 'ENOENT') {
    return new BytedCliError('not_installed', 'bytedcli is not installed', stderr, stdout)
  }
  if (isKilledByTimeout(error)) {
    return new BytedCliError('timeout', 'bytedcli command timed out', stderr, stdout)
  }

  // Some bytedcli subcommands exit non-zero while still writing a structured JSON error envelope to stdout.
  const combined = `${stdout}\n${stderr}\n${message}`
  if (/CODEBASE_NOT_FOUND|merge request not found|not found for branch/i.test(combined)) {
    return new BytedCliError('not_found', message || 'Codebase MR not found', stderr, stdout)
  }
  if (
    /unauthorized|unauthenticated|auth_required|not logged in|login required|token expired|invalid token|forbidden|permission denied|401\b/i.test(
      combined
    )
  ) {
    return new BytedCliError(
      'auth_required',
      'bytedcli Codebase authentication required',
      stderr,
      stdout
    )
  }

  return new BytedCliError(
    'command_failed',
    stderr.trim() || message || 'bytedcli command failed',
    stderr,
    stdout
  )
}

/**
 * Runs a read-only `bytedcli --json ...` command with timeout, concurrency limiting,
 * and structured error classification.
 */
export async function runBytedCliJson(
  args: readonly string[],
  options: BytedCliExecOptions = {}
): Promise<unknown> {
  const binary = options.binary ?? 'bytedcli'
  if (binary === 'bytedcli' && Date.now() < missingBinaryUntil) {
    throw new BytedCliError('not_installed', 'bytedcli is not installed')
  }

  await acquireSlot(options.signal)
  try {
    const fullArgs = args[0] === '--json' ? args : ['--json', ...args]
    const timeoutMs = options.timeoutMs ?? DEFAULT_BYTEDCLI_TIMEOUT_MS
    const env = buildBytedCliEnv(options.env)
    const { stdout, stderr } = await activeRunner(binary, fullArgs, {
      input: options.input,
      cwd: options.cwd,
      timeoutMs,
      maxBuffer: DEFAULT_BYTEDCLI_MAX_BUFFER_BYTES,
      env,
      signal: options.signal
    })
    try {
      return JSON.parse(stdout)
    } catch {
      throw new BytedCliError('invalid_json', 'bytedcli returned invalid JSON', stderr, stdout)
    }
  } catch (error) {
    const classified = classifyBytedCliError(error, options.signal)
    if (classified.kind === 'not_installed' && binary === 'bytedcli') {
      missingBinaryUntil = Date.now() + MISSING_BINARY_COOLDOWN_MS
    }
    throw classified
  } finally {
    releaseSlot()
  }
}
