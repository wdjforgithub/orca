import {
  parseAgentJournalItemKey,
  agentJournalSubmissionKey
} from '../../agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { rowsBesideStreamedText } from '../../agent-session/view/structured-agent-session-streamed-text-rows'

export function journalHarnessSwitch({ body }: AgentJournalRenderItem) {
  return body.kind === 'status' && body.presentation === AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION
    ? body.harnessSwitch
    : undefined
}

export const CUT_TURN_NOTICE_ROW = 'cut-turn-notice:'

function itemAgent(id: string): string | undefined {
  let key = parseAgentJournalItemKey(id)
  if (key?.provider === 'orca' && key.clientMessageId.startsWith(CUT_TURN_NOTICE_ROW)) {
    key = parseAgentJournalItemKey(key.clientMessageId.slice(CUT_TURN_NOTICE_ROW.length))
  }
  return key?.provider === 'legacy'
    ? key.agent
    : key?.provider === 'orca'
      ? undefined
      : key?.provider
}

const cache = new WeakMap<readonly AgentJournalRenderItem[], NativeChatAgentHistory>()
const EMPTY: readonly AgentJournalRenderItem[] = []

export type NativeChatAgentHistory = {
  rowAgent(id: string): string | undefined
  submissionAgent(submission: AgentJournalSubmission): string | undefined
}

/** Index once per journal structure, never once per streamed token or rendered notice. */
export function nativeChatAgentHistory(
  items: readonly AgentJournalRenderItem[] = EMPTY
): NativeChatAgentHistory {
  const rows = rowsBesideStreamedText(items)
  const cached = cache.get(rows)
  if (cached) {
    return cached
  }
  const switches = rows.flatMap((item) => {
    const change = journalHarnessSwitch(item)
    return change ? [{ ...change, sequence: item.sequence }] : []
  })
  const agents = new Map<string, string>()
  let segment: string | undefined = switches.at(0)?.fromAgent
  for (const item of rows) {
    segment = journalHarnessSwitch(item)?.toAgent ?? segment
    const { body } = item
    if (
      body.kind !== 'turn' &&
      body.kind !== 'status' &&
      !(body.kind === 'message' && body.role === 'user')
    ) {
      continue
    }
    const agent =
      segment ??
      (body.kind === 'status' ? body.providerFrame?.provider : undefined) ??
      itemAgent(item.itemId) ??
      (item.turnScope?.kind === 'turn' ? itemAgent(item.turnScope.turnItemId) : undefined)
    if (agent) {
      agents.set(item.itemId, agent)
    }
  }
  const history: NativeChatAgentHistory = {
    rowAgent: (id) => agents.get(id) ?? itemAgent(id),
    submissionAgent: (submission) => {
      if (submission.targetSelection) {
        return submission.targetSelection.agent
      }
      const sequence = submission.submittedSequence
      // A rejection can move the placeholder past a switch; prefer its original send position.
      if (sequence !== undefined && switches.length) {
        return (
          switches.findLast((change) => change.sequence <= sequence)?.toAgent ??
          switches[0]?.fromAgent
        )
      }
      return (
        agents.get(agentJournalSubmissionKey(submission.clientMessageId)) ??
        (submission.providerItemId ? itemAgent(submission.providerItemId) : undefined)
      )
    }
  }
  cache.set(rows, history)
  return history
}
