import { expect, it } from 'vitest'
import { recognizeAgentProcessFromCommandLine } from './agent-process-recognition'

const shim = 'node "C:/Program Files/node_modules/@bytedance/doubao-cli/scripts/run.cjs"'

it.each<[string, string | undefined]>([
  ['doubao.exe', 'doubao'],
  ['doubao --skill-dir ./skills --plan', 'doubao'],
  ['doubao --goal --skill-dir=./skills', 'doubao'],
  [
    'node /lib/node_modules/@bytedance-dev/doubao-cli/scripts/run.cjs --resume abc --skill-dir ./s',
    'doubao'
  ],
  ['doubao --skill-dir ./skills -p -', undefined],
  ['doubao --plan --goal -p task', undefined],
  [`${shim} -C "my project" -c`, 'doubao'],
  ['doubao -C=project --continue', 'doubao'],
  ['doubao --model=m --effort=high --permission-mode=ask_risky --resume=123', 'doubao'],
  ['doubao --resume', 'doubao'],
  ['doubao --resume 123 --model m --effort medium', 'doubao'],
  [`${shim} --resume 123 -p -`, undefined],
  ['doubao -c -p prompt', undefined],
  ['doubao --model= --list', undefined],
  ['doubao --resume --list', undefined],
  ['doubao model list --json', undefined],
  ['doubao -C here --export 123', undefined],
  ['doubao acp serve', undefined],
  ['doubao login', undefined],
  ['doubao auth status --verify', undefined],
  ['doubao --service-start', undefined]
])('recognizes only interactive Doubao commands: %s', (command, agent) => {
  expect(recognizeAgentProcessFromCommandLine(command)?.agent).toBe(agent)
})
