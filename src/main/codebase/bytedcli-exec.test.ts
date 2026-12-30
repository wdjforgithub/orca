import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BytedCliError,
  DEFAULT_BYTEDCLI_CONCURRENCY,
  runBytedCliJson,
  setBytedCliExecTestHooks
} from './bytedcli-exec'

afterEach(() => {
  setBytedCliExecTestHooks({
    runner: null,
    maxConcurrency: DEFAULT_BYTEDCLI_CONCURRENCY,
    resetState: true
  })
})

describe('bytedcli exec wrapper', () => {
  it('prepends --json and parses JSON stdout', async () => {
    const runner = vi.fn(async () => ({
      stdout: JSON.stringify({ status: 'success', data: { ok: true } }),
      stderr: ''
    }))
    setBytedCliExecTestHooks({ runner, resetState: true })

    const result = await runBytedCliJson(['codebase', 'mr', 'list', '-R', 'ad/ads-infra-fe'])
    expect(result).toEqual({ status: 'success', data: { ok: true } })
    expect(runner).toHaveBeenCalledWith(
      'bytedcli',
      ['--json', 'codebase', 'mr', 'list', '-R', 'ad/ads-infra-fe'],
      expect.objectContaining({ timeoutMs: 15_000 })
    )
  })

  it('classifies ENOENT as not_installed and applies missing-binary cooldown', async () => {
    const runner = vi.fn(async () => {
      const err = Object.assign(new Error('spawn bytedcli ENOENT'), { code: 'ENOENT' })
      throw err
    })
    setBytedCliExecTestHooks({ runner, resetState: true })

    await expect(runBytedCliJson(['codebase', 'mr', 'list'])).rejects.toMatchObject({
      name: 'BytedCliError',
      kind: 'not_installed'
    })
    // Second call during cooldown short-circuits without spawning again.
    await expect(runBytedCliJson(['codebase', 'mr', 'list'])).rejects.toMatchObject({
      name: 'BytedCliError',
      kind: 'not_installed'
    })
    expect(runner).toHaveBeenCalledTimes(1)
  })

  it('classifies timeout, auth errors, and invalid JSON fail-closed', async () => {
    setBytedCliExecTestHooks({
      runner: async () => {
        throw Object.assign(new Error('Command timed out'), { killed: true, signal: 'SIGTERM' })
      },
      resetState: true
    })
    await expect(runBytedCliJson(['codebase', 'mr', 'list'])).rejects.toMatchObject({
      kind: 'timeout'
    })

    setBytedCliExecTestHooks({
      runner: async () => {
        throw Object.assign(new Error('exit 1'), { stderr: 'Error: token expired, login required' })
      },
      resetState: true
    })
    await expect(runBytedCliJson(['codebase', 'mr', 'list'])).rejects.toMatchObject({
      kind: 'auth_required'
    })

    setBytedCliExecTestHooks({
      runner: async () => ({ stdout: 'not valid json', stderr: '' }),
      resetState: true
    })
    await expect(runBytedCliJson(['codebase', 'mr', 'list'])).rejects.toMatchObject({
      kind: 'invalid_json'
    })
  })

  it('enforces bounded concurrency and supports aborting queued calls', async () => {
    let active = 0
    let peak = 0
    const releases: (() => void)[] = []

    setBytedCliExecTestHooks({
      maxConcurrency: 2,
      runner: async () => {
        active += 1
        peak = Math.max(peak, active)
        await new Promise<void>((resolve) => releases.push(resolve))
        active -= 1
        return { stdout: '{"status":"success","data":{}}', stderr: '' }
      },
      resetState: true
    })

    const controller = new AbortController()
    const p1 = runBytedCliJson(['codebase', 'mr', 'list'])
    const p2 = runBytedCliJson(['codebase', 'mr', 'list'])
    const p3 = runBytedCliJson(['codebase', 'mr', 'list'], { signal: controller.signal })
    const p4 = runBytedCliJson(['codebase', 'mr', 'list'])

    await Promise.resolve()
    expect(peak).toBe(2)

    controller.abort()
    await expect(p3).rejects.toBeInstanceOf(BytedCliError)
    await expect(p3).rejects.toMatchObject({ kind: 'aborted' })

    while (releases.length > 0) {
      releases.shift()!()
      await Promise.resolve()
    }
    // Release p4 once it enters active runner.
    await new Promise((resolve) => setTimeout(resolve, 0))
    while (releases.length > 0) {
      releases.shift()!()
    }

    await Promise.all([p1, p2, p4])
    expect(peak).toBe(2)
  })
})
