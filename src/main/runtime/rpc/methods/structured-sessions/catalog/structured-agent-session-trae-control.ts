import { TraeControlParams } from '../../../../../../shared/rpc-contract/structured-agent-session/trae-control'
import { TraexSessionAdapter } from '../../../../../traex/traex-session-adapter'
import { defineMethod } from '../../../core'
import { requireInstalledStructuredHost } from '../creation/structured-agent-session-gate'

export const TRAE_CONTROL_METHOD = defineMethod({
  name: 'agentSession.traeControl',
  permission: 'workspace',
  share: 'not-shared',
  callers: { phone: 'refused', teammate: 'refused' },
  params: TraeControlParams,
  handler: async (input, ctx) => {
    const host = await requireInstalledStructuredHost(ctx, input.sessionId)
    const record = host.deps.store.getRecord(input.sessionId)
    const adapter = record && host.deps.agents.registration(record.provider)?.adapter
    if (!(adapter instanceof TraexSessionAdapter)) {
      throw new Error('Select a TRAE CLI chat')
    }
    return adapter.control(input)
  }
})
