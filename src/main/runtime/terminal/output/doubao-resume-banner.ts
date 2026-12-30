import { recognizeAgentProcessFromCommandLine } from '../../../../shared/agent-status/process/agent-process-recognition'
import type { HeadlessEmulator } from '../../../daemon/emulation/headless-emulator'
import { stripAnsiEscapeSequences } from '../../../../shared/terminal/protocol/escape/ansi-escape-sequences'

const RESUME_BANNER =
  /Resume this session with:\s+doubao\s+--resume\s+'([A-Za-z0-9][A-Za-z0-9_-]{0,127})'/
const lastBannerByEmulator = new WeakMap<HeadlessEmulator, string>()
const doubaoIdentities = new WeakMap<HeadlessEmulator, { command?: string; doubao: boolean }>()

function isDoubaoEmulator(
  emulator: HeadlessEmulator,
  startupCommand: string | undefined,
  launchAgent: string | null | undefined
): boolean {
  if (launchAgent === 'doubao') {
    return true
  }
  let identity = doubaoIdentities.get(emulator)
  if (!identity || identity.command !== startupCommand) {
    identity = {
      command: startupCommand,
      doubao: recognizeAgentProcessFromCommandLine(startupCommand)?.agent === 'doubao'
    }
    doubaoIdentities.set(emulator, identity)
  }
  return identity.doubao
}

/** Doubao prints `Resume this session with: doubao --resume '<id>'` when its TUI exits. */
export function observeDoubaoResumeBanner(
  emulator: HeadlessEmulator,
  data: string,
  startupCommand: string | undefined,
  launchAgent: string | null | undefined
): string | null {
  if (!isDoubaoEmulator(emulator, startupCommand, launchAgent)) {
    return null
  }
  const text = `${emulator.getVisibleLines().join('\n')}\n${stripAnsiEscapeSequences(data)}`
  const id = RESUME_BANNER.exec(text)?.[1]
  if (!id || lastBannerByEmulator.get(emulator) === id) {
    return null
  }
  lastBannerByEmulator.set(emulator, id)
  return id
}
