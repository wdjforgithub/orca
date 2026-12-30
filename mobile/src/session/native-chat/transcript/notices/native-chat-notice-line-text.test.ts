import { describe, expect, it } from 'vitest'
import {
  agentSessionFailureFact,
  type AgentSessionFailureFact
} from '../../../../../../src/shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../../../../src/shared/agent-session/failures/agent-session-failure-words'
import { AGENT_SESSION_RESTART_CONTINUATION_NOTE } from '../../../../../../src/shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import type { Translate } from '../../../../i18n/mobile-i18n'
import { mobileNativeChatUnsentNotices } from '../../status/mobile-native-chat-unsent-notices'
import type { AgentJournalSubmission } from '../../../../../../src/shared/agent-session/journal/agent-session-journal-types'
import { noticeLineText } from './native-chat-notice-line-text'

const t: Translate = (key, _fallback, options) =>
  `[${key}${options?.agent ? `|${String(options.agent)}` : ''}]`

function hostRow() {
  return agentSessionFailureWords(agentSessionFailureFact('sessionRestoredWithHistory'), {
    surface: 'row',
    agentName: 'Antigravity'
  })
}

function lineText(
  text: string,
  failure: AgentSessionFailureFact | undefined,
  agentName = 'Antigravity'
): string {
  return noticeLineText({ type: 'text', text, failure }, { hostName: null, agentName }, t)
}

describe('noticeLineText', () => {
  it('translates the host words for a restored-with-history session', () => {
    const row = hostRow()
    expect(lineText(row.text, row.failure)).toBe(
      '[session.failure.sessionRestoredWithHistory|Antigravity]'
    )
  })

  it('translates the host words for an MCP replacement', () => {
    const row = agentSessionFailureWords(agentSessionFailureFact('sessionReplacedForMcpServers'), {
      surface: 'row',
      agentName: 'Antigravity'
    })
    expect(lineText(row.text, row.failure)).toBe('[session.failure.sessionReplacedForMcpServers]')
  })

  it('keeps host text the fact does not fully describe', () => {
    const row = hostRow()
    const withExtra = `${row.text} (session abc123)`
    expect(lineText(withExtra, row.failure)).toBe(withExtra)
    expect(lineText(row.text, row.failure, 'Other')).toBe(row.text)
  })

  it('does not relabel historical quota failures with the current provider', () => {
    const row = agentSessionFailureWords(agentSessionFailureFact('usageLimitReached'), {
      surface: 'row',
      agentName: 'Doubao'
    })
    expect(lineText(row.text, row.failure, 'Trae')).toBe('Doubao hit its usage limit.')
    expect(lineText(row.text, row.failure, 'Doubao')).toBe('[chat.usageLimit.reached|Doubao]')
  })

  it('attributes rejected sends by their original sequence unless they targeted another agent', () => {
    const rejected: AgentJournalSubmission = {
      clientMessageId: 'sent',
      dispatchState: 'rejected',
      fence: 1,
      reason: null,
      submittedAt: 1,
      resolvedAt: 3,
      providerItemId: null,
      payloadFingerprint: 'send',
      submittedSequence: 1,
      rejection: { kind: 'providerExited' }
    }
    const notices = mobileNativeChatUnsentNotices(
      {
        items: [
          {
            itemId: 'divider',
            sequence: 2,
            revision: 1,
            observedAt: 2,
            body: {
              kind: 'status',
              text: '',
              presentation: 'harness-switched',
              harnessSwitch: { fromAgent: 'doubao', toAgent: 'trae' }
            }
          }
        ],
        submissions: [
          rejected,
          { ...rejected, clientMessageId: 'targeted', targetSelection: { agent: 'codex' } }
        ]
      },
      'trae',
      t
    )
    expect(notices.texts.get('orca:sent')).toContain('|Doubao]')
    expect(notices.texts.get('orca:targeted')).toContain('|Codex]')
  })

  it('keeps plain host text and still translates restart notes', () => {
    expect(lineText('Agent restarted by the host.', undefined)).toBe('Agent restarted by the host.')
    expect(lineText(AGENT_SESSION_RESTART_CONTINUATION_NOTE, undefined)).toBe(
      '[chat.restartNote.continued]'
    )
  })
})
