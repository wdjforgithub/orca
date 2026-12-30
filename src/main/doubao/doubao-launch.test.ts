import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { resolveAgentLaunchCommand } from '#shared/agent-launch/startup/tui-agent-launch-command'
import {
  agentSessionSignInCommand,
  agentSessionSignInEnv
} from '#shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import { DOUBAO_LAUNCH_SPEC } from './doubao-acp-launch-spec'
import { doubaoSkillArgs } from './doubao-skill-args'

it.each(['plan', 'goal'])(
  'launches %s only for a new terminal and skips startup updates',
  (mode) => {
    const result = resolveAgentLaunchCommand({
      agent: 'doubao',
      platform: 'linux',
      cmdOverrides: {},
      shell: 'posix',
      sessionOptions: { doubaoMode: mode }
    })
    expect(result).toMatchObject({
      ok: true,
      command: expect.stringContaining(`--${mode}`),
      startupEnv: { DOUBAO_CLI_NO_UPDATE_CHECK: '1' }
    })
    if (result.ok) {
      expect(result.resumeLaunch.agentCommand).not.toContain(`--${mode}`)
    }
  }
)

it('uses the terminal QR flow for server sign-in and suppresses startup checks', () => {
  expect(agentSessionSignInCommand('doubao', { shell: 'posix', remote: true })).toContain(
    '--qr=small'
  )
  expect(agentSessionSignInEnv('doubao')).toEqual({ DOUBAO_CLI_NO_UPDATE_CHECK: '1' })
  expect(DOUBAO_LAUNCH_SPEC.env).toMatchObject({ DOUBAO_CLI_NO_UPDATE_CHECK: '1' })
})

it('only forwards resolved skill directories to the shared server', () => {
  const cwd = resolve('workspace')
  const home = resolve('home')
  const args = [
    '--goal',
    '--skill-dir',
    './skills with spaces',
    '--skill-dir=~/common',
    '--',
    '--skill-dir=ignored'
  ]
  expect(doubaoSkillArgs(args, cwd, { HOME: home })).toEqual([
    '--skill-dir',
    resolve(cwd, 'skills with spaces'),
    '--skill-dir',
    resolve(home, 'common')
  ])
  expect(() => doubaoSkillArgs(['--skill-dir', '--goal'], cwd, {})).toThrow()
})
