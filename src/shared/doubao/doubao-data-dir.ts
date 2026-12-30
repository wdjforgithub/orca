import { join } from 'node:path'

export const DOUBAO_SESSION_ENV_DIR = 'orca-sessions'
export const DOUBAO_CONVERSATION_ID_ENV = 'MCP_VM_CONVERSATION_ID'

export function defaultDoubaoDataDir(
  homePath: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim() || join(homePath, 'AppData', 'Local')
    return join(localAppData, 'doubao_cli')
  }
  if (platform === 'darwin') {
    return join(homePath, 'Library', 'Application Support', 'doubao_cli')
  }
  const xdgDataHome = env.XDG_DATA_HOME?.trim() || join(homePath, '.local', 'share')
  return join(xdgDataHome, 'doubao_cli')
}

export const DOUBAO_HISTORY_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/

export function doubaoHistoryDir(homePath: string): string {
  return join(process.env.DOUBAO_HOME?.trim() || defaultDoubaoDataDir(homePath), 'orca-history')
}
