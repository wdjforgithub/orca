import type { ChildProcess } from 'node:child_process'
import { spawnProcess } from '@orca/process-host'
import { homedir } from 'node:os'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveCliCommand } from '../../shared/shell/command-resolution/node-cli-command-resolution'
import { traexRecord } from './traex-protocol'
import { getTraeHooksConfigPath, traePrivateHome } from './hook-settings'

const HOOK_TRUST_TIMEOUT_MS = 15_000
const REQUEST_TIMEOUT_MS = 8_000

type ListedHook = {
  key: string
  command: string | null
  currentHash: string | null
  trustStatus: string | null
}

type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

function collectHooks(result: unknown): ListedHook[] {
  const data = traexRecord(result).data
  const rows = Array.isArray(data) ? data : []
  const hooks: ListedHook[] = []
  for (const entry of rows) {
    const listed = traexRecord(entry).hooks
    if (!Array.isArray(listed)) {
      continue
    }
    for (const value of listed) {
      const hook = traexRecord(value)
      if (typeof hook.key !== 'string') {
        continue
      }
      hooks.push({
        key: hook.key,
        command: typeof hook.command === 'string' ? hook.command : null,
        currentHash: typeof hook.currentHash === 'string' ? hook.currentHash : null,
        trustStatus: typeof hook.trustStatus === 'string' ? hook.trustStatus : null
      })
    }
  }
  return hooks
}

function canonicalHooksPath(env: NodeJS.ProcessEnv): string {
  const path = getTraeHooksConfigPath(env)
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/** Trust Orca's managed Trae hooks using Trae's own hashes (hooks/list + config/batchWrite). */
export async function grantTraeHookTrust(args: {
  command: string
  expectedEvents: number
  env?: NodeJS.ProcessEnv
}): Promise<{ granted: boolean; detail?: string }> {
  const env = args.env ?? process.env
  const canonicalHooks = canonicalHooksPath(env)
  let child: ChildProcess | null = null
  try {
    const resolved = resolveCliCommand('traecli', {
      pathEnv: env.PATH ?? env.Path ?? null,
      homePath: env.HOME ?? env.USERPROFILE
    })
    const launchEnv = Object.fromEntries(
      Object.entries({ ...env, TRAECLI_HOME: traePrivateHome(env) }).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
      )
    )
    child = spawnProcess({
      program: resolved,
      args: ['app-server', '--stdio'],
      cwd: homedir(),
      env: launchEnv,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const processChild = child
    let buffer = ''
    let stderr = ''
    const pending = new Map<number, PendingRequest>()
    const failAll = (error: Error): void => {
      for (const request of pending.values()) {
        clearTimeout(request.timer)
        request.reject(error)
      }
      pending.clear()
    }
    processChild.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 2_000) {
        stderr += chunk.toString('utf8')
      }
    })
    processChild.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let index = buffer.indexOf('\n')
      while (index !== -1) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf('\n')
        if (!line) {
          continue
        }
        let frame: Record<string, unknown>
        try {
          frame = traexRecord(JSON.parse(line))
        } catch {
          continue
        }
        const id = frame.id
        if (typeof id !== 'number') {
          continue
        }
        const request = pending.get(id)
        if (!request) {
          continue
        }
        pending.delete(id)
        clearTimeout(request.timer)
        const error = traexRecord(frame.error)
        if (frame.error !== undefined) {
          request.reject(
            new Error(typeof error.message === 'string' ? error.message : 'TRAE CLI request failed')
          )
        } else {
          request.resolve(frame.result)
        }
      }
    })
    processChild.on('error', (error) => failAll(error))
    processChild.on('close', () => failAll(new Error(stderr.trim() || 'TRAE CLI exited')))
    processChild.stdin?.on('error', (error) => failAll(error))
    let nextId = 1
    const request = (method: string, params: Record<string, unknown>): Promise<unknown> =>
      new Promise((resolveRequest, rejectRequest) => {
        const id = nextId++
        const timer = setTimeout(() => {
          pending.delete(id)
          rejectRequest(new Error(`TRAE CLI ${method} timed out`))
        }, REQUEST_TIMEOUT_MS)
        pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer })
        processChild.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      })
    const notify = (method: string): void => {
      processChild.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`)
    }
    const finish = (): void => {
      try {
        processChild.kill('SIGKILL')
      } catch {
        // The child may already have exited.
      }
    }
    const overall = setTimeout(finish, HOOK_TRUST_TIMEOUT_MS)
    overall.unref?.()
    try {
      await request('initialize', {
        clientInfo: { name: 'orca_desktop', title: 'Orca', version: '1' },
        capabilities: { experimentalApi: true }
      })
      notify('initialized')
      const cwd = process.cwd()
      const isManaged = (hook: ListedHook): boolean =>
        hook.command === args.command && hook.key.startsWith(`${canonicalHooks}:`)
      const before = collectHooks(await request('hooks/list', { cwds: [cwd] }))
      const managed = before.filter(
        (hook) => isManaged(hook) && hook.currentHash !== null && hook.trustStatus !== null
      )
      if (managed.length !== args.expectedEvents) {
        return {
          granted: false,
          detail: `Trae reported ${managed.length} of ${args.expectedEvents} managed hook entries`
        }
      }
      const untrusted = managed.filter((hook) => hook.trustStatus !== 'trusted')
      if (untrusted.length > 0) {
        const value: Record<string, { trusted_hash: string }> = {}
        for (const hook of untrusted) {
          if (hook.currentHash !== null) {
            value[hook.key] = { trusted_hash: hook.currentHash }
          }
        }
        await request('config/batchWrite', {
          edits: [{ keyPath: 'hooks.state', value, mergeStrategy: 'upsert' }],
          reloadUserConfig: true
        })
      }
      const after = collectHooks(await request('hooks/list', { cwds: [cwd] }))
      return after.some((hook) => isManaged(hook) && hook.trustStatus !== 'trusted')
        ? { granted: false, detail: 'Some managed Trae hook entries stayed untrusted' }
        : { granted: true }
    } finally {
      clearTimeout(overall)
      finish()
    }
  } catch (error) {
    return {
      granted: false,
      detail: error instanceof Error ? error.message : String(error)
    }
  } finally {
    try {
      child?.kill('SIGKILL')
    } catch {
      // Already exited.
    }
  }
}
