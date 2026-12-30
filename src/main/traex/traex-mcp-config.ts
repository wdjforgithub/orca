import type { SessionMcpTools } from '../mcp-servers/session-mcp-tools'

/** Trae's app-server takes flattened dotted config keys, as Codex's does. */
export function traexMcpConfig(tools: SessionMcpTools): Record<string, unknown> {
  const entries: [string, unknown][] = []
  for (const server of tools.servers) {
    const key = `mcp_servers.${server.name}`
    if ('url' in server) {
      entries.push([`${key}.url`, server.url])
      if (server.headers) {
        entries.push([`${key}.http_headers`, server.headers])
      }
    } else {
      entries.push([`${key}.command`, server.command], [`${key}.args`, server.args])
      if (server.env) {
        entries.push([`${key}.env`, server.env])
      }
    }
  }
  return Object.fromEntries(entries)
}
