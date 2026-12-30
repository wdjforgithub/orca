import { expect, it, vi } from 'vitest'
import { agentSessionRecordFixture } from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { AgentSessionOwnerProbe } from '../../../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { renewAgentSessionLease } from '../../../runtime/agent-session/ownership/agent-session-lease-transitions'
import { StructuredAgentSessionLeaseRenewer } from './structured-agent-session-lease-renewer'

it('leaves denied renewals unchanged but warns on unknown ownership only without proof of exit', async () => {
  const record = agentSessionRecordFixture()
  let probe: AgentSessionOwnerProbe = { outcome: 'indeterminate', reason: 'no start time' }
  let ended = true
  const warn = vi.fn()
  const renew = async (args: { fence: number; childProbe: AgentSessionOwnerProbe; now: number }) =>
    renewAgentSessionLease({ ...args, record, leaseTtlMs: 30_000 })
  const renewer = new StructuredAgentSessionLeaseRenewer({
    store: {
      listLeaseHolders: () => [record],
      renewLease: renew,
      renewLeases: (renewals) => Promise.all(renewals.map(renew))
    },
    childExited: (id, fence) =>
      ended && id === record.sessionId && fence === record.lease.runtimeFence,
    holdsLiveChild: () => false,
    probe: async () => probe,
    now: () => 42,
    logger: { warn, error: expect.unreachable }
  })
  await renewer.renewNow()
  ended = false
  probe = { outcome: 'pid-absent' }
  await renewer.renewNow()
  expect(warn).not.toHaveBeenCalled()
  probe = { outcome: 'indeterminate', reason: 'no start time' }
  await renewer.renewNow()
  expect(warn).toHaveBeenCalledOnce()
  expect(record.lease.lastRenewedAt).toBe(30_000)
})
