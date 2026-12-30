import { describe, expect, it } from 'vitest'
import { observeDoubaoResumeBanner } from './doubao-resume-banner'
import type { HeadlessEmulator } from '../../../daemon/emulation/headless-emulator'

function emulator(lines: string[]): HeadlessEmulator {
  return { getVisibleLines: () => lines } as unknown as HeadlessEmulator
}

describe('observeDoubaoResumeBanner', () => {
  it('reads the resume session id from a doubao banner and reports it once per emulator', () => {
    const screen = emulator(["Resume this session with: doubao --resume '38460886829584130'"])
    expect(observeDoubaoResumeBanner(screen, '', 'doubao', 'doubao')).toBe('38460886829584130')
    expect(observeDoubaoResumeBanner(screen, '', 'doubao', 'doubao')).toBeNull()
    expect(observeDoubaoResumeBanner(emulator(['other']), '', 'codex', 'codex')).toBeNull()
  })
})
