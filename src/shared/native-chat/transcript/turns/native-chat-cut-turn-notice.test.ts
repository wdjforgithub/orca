import type { AgentSessionHarnessSwitchRow } from '../../../agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../agent-session/journal/agent-session-journal-types'
import { withNativeChatCutTurnNotices } from './native-chat-cut-turn-notice'

function cut(sequence: number, itemId = `turn-${sequence}`): AgentJournalRenderItem {
  return {
    itemId,
    revision: 1,
    sequence,
    observedAt: sequence,
    body: { kind: 'turn', turnId: itemId, state: 'interrupted' }
  }
}

function divider(
  sequence: number,
  fromAgent: AgentSessionHarnessSwitchRow['fromAgent'],
  toAgent: AgentSessionHarnessSwitchRow['toAgent']
): AgentJournalRenderItem {
  return {
    itemId: `switch-${sequence}`,
    revision: 1,
    sequence,
    observedAt: sequence,
    body: {
      kind: 'status',
      presentation: 'harness-switched',
      text: '',
      harnessSwitch: { fromAgent, toAgent }
    }
  }
}

function stopped(agent: string) {
  return `${agent} stopped while this response was in progress. You can continue in this conversation.`
}

it('places a cut before the harness switch and keeps its cached identity after switching', () => {
  const items = [cut(1), divider(2, 'doubao', 'trae')]
  const before = withNativeChatCutTurnNotices(items, { agentName: 'Doubao' })
  const after = withNativeChatCutTurnNotices(items, { agentName: 'Trae' })
  expect(after[1]?.body).toMatchObject({ text: stopped('Doubao') })
  expect(after[1]).toBe(before[1])
  expect(after[2]).toBe(items[1])
})

it.each([
  ['legacy:doubao:sid:t1', 'Doubao'],
  ['codex:sid:t1:0', 'Codex'],
  ['claude:sid:t1', 'Claude']
])('recovers a paged turn from %s without a divider', (id, agent) => {
  expect(withNativeChatCutTurnNotices([cut(1, id)], { agentName: 'Trae' })[1]?.body).toMatchObject({
    text: stopped(agent)
  })
})

it('keeps each interrupted turn in its own harness segment', () => {
  const items = [cut(1), divider(2, 'doubao', 'trae'), cut(3), divider(4, 'trae', 'codex'), cut(5)]
  const notices = withNativeChatCutTurnNotices(items, { agentName: 'Codex' }).flatMap(({ body }) =>
    body.kind === 'status' && body.failure ? [body.text] : []
  )
  expect(notices).toEqual([stopped('Doubao'), stopped('Trae'), stopped('Codex')])
})

it('adds a notice after a cut turn for a chat whose agent is not known yet', () => {
  const cut: AgentJournalRenderItem = {
    itemId: 'turn',
    revision: 1,
    sequence: 1,
    observedAt: 1,
    body: { kind: 'turn', turnId: 't', state: 'interrupted' }
  }
  expect(withNativeChatCutTurnNotices([cut], { agentName: undefined })).toHaveLength(2)
})
