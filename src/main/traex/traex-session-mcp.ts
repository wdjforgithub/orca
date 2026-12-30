import type {
  AgentSessionMcpResult,
  AgentSessionMcpServer,
  AgentSessionMcpServerStatus
} from '../../shared/agent-session/options/protocol/agent-session-mcp'
import type { StructuredAgentSessionAdapter } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { traexRecord } from './traex-protocol'
import type { TraexSession } from './traex-session'

const MCP_TIMEOUT_MS = 30_000
const ERROR_MAX_CHARS = 160

const RUNTIME_STATUS: Record<string, AgentSessionMcpServerStatus> = {
  connected: 'connected',
  notStarted: 'pending',
  starting: 'pending',
  authenticationRequired: 'needs-auth',
  failed: 'failed',
  cancelled: 'failed',
  disabled: 'disabled'
}

function liveSession(sessions: Map<string, TraexSession>, sessionId: string): TraexSession | null {
  const session = sessions.get(sessionId)
  return session && !session.ended && !session.connection.closed ? session : null
}

async function listTraexMcpServers(session: TraexSession): Promise<AgentSessionMcpServer[]> {
  const reply = await session.connection.request(
    'mcpServerStatus/list',
    {
      detail: 'toolsAndAuthOnly',
      ...(session.threadId ? { threadId: session.threadId } : {})
    },
    { timeoutMs: MCP_TIMEOUT_MS }
  )
  const data = traexRecord(reply).data
  if (!Array.isArray(data)) {
    return []
  }
  return data.flatMap((value): AgentSessionMcpServer[] => {
    const entry = traexRecord(value)
    if (typeof entry.name !== 'string') {
      return []
    }
    const runtimeStatus = typeof entry.runtimeStatus === 'string' ? entry.runtimeStatus : null
    const toolsError = typeof entry.toolsError === 'string' ? entry.toolsError : null
    const status: AgentSessionMcpServerStatus = runtimeStatus
      ? (RUNTIME_STATUS[runtimeStatus] ?? 'pending')
      : toolsError
        ? 'failed'
        : 'connected'
    const tools = traexRecord(entry.tools)
    const error = status === 'failed' && toolsError ? toolsError.slice(0, ERROR_MAX_CHARS) : null
    return [
      {
        name: entry.name,
        status,
        source: typeof entry.pluginId === 'string' ? 'plugin' : null,
        toolCount: status === 'connected' ? Object.keys(tools).length : null,
        error,
        canSignIn: false,
        canReconnect: status === 'failed',
        canToggle: false
      }
    ]
  })
}

export function manageTraexSessionMcp(
  sessions: Map<string, TraexSession>
): NonNullable<StructuredAgentSessionAdapter['manageMcp']> {
  return async (record, operation): Promise<AgentSessionMcpResult> => {
    const live = liveSession(sessions, record.sessionId)
    if (!live) {
      return { status: 'not-running' }
    }
    switch (operation.action) {
      case 'status':
        return { status: 'ok', servers: await listTraexMcpServers(live) }
      case 'reconnect':
        await live.connection.request('config/mcpServer/reload', undefined, {
          timeoutMs: MCP_TIMEOUT_MS
        })
        return { status: 'ok', servers: await listTraexMcpServers(live) }
      default:
        throw new Error('Trae CLI does not support this MCP action yet.')
    }
  }
}
