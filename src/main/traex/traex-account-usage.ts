import type { AgentSessionAccountUsage } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-usage'
import {
  traexNonnegativeNumber as amount,
  traexRecord,
  traexText,
  traexTimestampMs
} from './traex-protocol'

export function traexAccountUsage(value: unknown): AgentSessionAccountUsage {
  const data = traexRecord(value)
  const limits: Extract<AgentSessionAccountUsage, { status: 'trae' }>['limits'] = []
  const agent = traexRecord(data.agentPlan)
  const period = traexRecord(agent.currentPeriod)
  const used = amount(period.used)
  const quota = amount(period.quota)
  if (used !== undefined && quota !== undefined) {
    limits.push({
      name: 'Agent Plan',
      value: `${used} / ${quota}`,
      resetsAt: traexTimestampMs(period.resetsAt)
    })
  }
  const addon = amount(agent.addonRemainingAfp)
  if (addon !== undefined) {
    limits.push({ name: 'Add-on AFP', value: String(addon) })
  }

  const buckets = Object.entries(traexRecord(data.rateLimitsByLimitId))
  if (!buckets.length) {
    buckets.push(['TRAE', data.rateLimits])
  }
  for (const [id, raw] of buckets) {
    const bucket = traexRecord(raw)
    const name = traexText(bucket.limitName) || traexText(bucket.limitId) || id
    for (const key of ['primary', 'secondary']) {
      const window = traexRecord(bucket[key])
      const percent = amount(window.usedPercent)
      if (percent === undefined) {
        continue
      }
      const minutes = amount(window.windowDurationMins)
      limits.push({
        name: `${name} · ${minutes ? `${minutes} min` : key}`,
        value: `${percent}%`,
        resetsAt: traexTimestampMs(window.resetsAt)
      })
    }
  }
  return limits.length ? { status: 'trae', limits } : { status: 'failed' }
}
