import { describe, expect, it } from 'vitest'
import {
  applyTraeManagedHooks,
  removeTraeManagedHooks,
  traeManagedHookEvents
} from './trae-hook-config'
import { TRAE_HOOK_EVENTS } from './hook-settings'

const file = 'trae-hook.sh'
const command =
  "if [ -f '/home/u/.orca/agent-hooks/trae-hook.sh' ]; then /bin/sh '/home/u/.orca/agent-hooks/trae-hook.sh'; fi"

describe('Trae managed hook config', () => {
  it('adds managed hooks while preserving user hooks, then removes only managed ones', () => {
    const user = {
      version: 1,
      hooks: {
        SessionStart: [{ hooks: [{ type: 'command', command: 'echo user', timeout: 5 }] }]
      }
    }
    const applied = applyTraeManagedHooks(user, TRAE_HOOK_EVENTS, command, file)
    expect(traeManagedHookEvents(applied, file)).toEqual(new Set(TRAE_HOOK_EVENTS))
    const startHooks = applied.hooks as Record<string, { hooks: { command: string }[] }[]>
    expect(startHooks.SessionStart?.[0]?.hooks[0]?.command).toBe('echo user')
    const removed = removeTraeManagedHooks(applied, file)
    expect(removed.changed).toBe(true)
    expect(traeManagedHookEvents(removed.config, file).size).toBe(0)
    const restored = removed.config.hooks as Record<string, unknown>
    expect(restored.SessionStart).toEqual(user.hooks.SessionStart)
    expect(restored.Stop).toBeUndefined()
  })
})
