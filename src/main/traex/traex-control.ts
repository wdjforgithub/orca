import { randomUUID } from 'node:crypto'
import type { TraeControl } from '../../shared/rpc-contract/structured-agent-session/trae-control'
import type { TraexSession } from './traex-session'
import { refreshTraexBackgroundTerminals } from './traex-background-task-stops'
import { traexRecord } from './traex-protocol'

/** The caller never chooses an App Server method or a thread outside the live chat. */
export async function controlTraexSession(session: TraexSession, input: TraeControl) {
  const { threadId, connection } = session
  if (!threadId || session.ended) {
    throw new Error('TRAE CLI thread is not running')
  }
  const request = async (method: string, params: Record<string, unknown> = {}) =>
    traexRecord(await connection.request(method, { threadId, ...params }, { timeoutMs: 10_000 }))

  switch (input.action) {
    case 'queue':
      return request('thread/queue/list', { cursor: input.cursor })
    case 'add':
    case 'update':
      return request(`thread/queue/${input.action}`, {
        ...(input.action === 'add'
          ? { clientUserMessageId: randomUUID() }
          : { queuedSubmissionId: input.id }),
        input: [{ type: 'text', text: input.text }]
      })
    case 'delete':
      return request('thread/queue/delete', { queuedSubmissionId: input.id })
    case 'reorder':
      return request('thread/queue/reorder', { queuedSubmissionIds: input.ids })
    case 'tasks':
      return request('thread/backgroundTerminals/list')
    case 'background':
    case 'stop': {
      if (input.action === 'background' && !session.activeTurn) {
        throw new Error('TRAE CLI has no active turn to move to the background')
      }
      const result =
        input.action === 'stop'
          ? await request('thread/backgroundTerminals/stop', { processId: input.id })
          : await request('turn/moveToBackground', { turnId: session.activeTurn })
      // A failed refresh must not make a confirmed operation look retryable.
      await refreshTraexBackgroundTerminals(session, threadId).catch(() => undefined)
      return result
    }
  }
}
