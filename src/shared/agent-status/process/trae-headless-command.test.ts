import { expect, it } from 'vitest'
import { isHeadlessOneShotAgentCommand } from './agent-headless-command'

it('distinguishes TRAE profiles and prompts from server and one-shot commands', () => {
  for (const args of [
    '-p review',
    '--profile exec resume id',
    'fork',
    '-- app-server',
    'hello exec'
  ]) {
    expect(isHeadlessOneShotAgentCommand('trae', ['traecli', ...args.split(' ')])).toBe(false)
  }
  for (const args of [
    '-p dev exec',
    'review',
    '--acp',
    'acp serve',
    'models',
    '--model=m app-server --stdio'
  ]) {
    expect(isHeadlessOneShotAgentCommand('trae', ['traecli', ...args.split(' ')])).toBe(true)
  }
})
