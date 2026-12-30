import { realpathSync } from 'node:fs'
import { parse } from 'smol-toml'
import { isLoadableToml } from '../agent-hooks/installation/configuration/loadable-toml'
import { escapeTomlBasicString } from '../codex/configuration/toml/config-toml-syntax'
import { editTomlConfig } from '../codex/trust/toml/config-toml-trust'

/** TRAE CLI keys trust by the exact real path. Keep any decision already recorded by the CLI. */
export function markTraexWorkspaceTrusted(workspacePath: string, configPath: string): void {
  const canonicalPath = realpathSync.native(workspacePath)
  editTomlConfig(configPath, 'seed', (existing) => {
    const { projects } = parse(existing)
    if (projects && typeof projects === 'object' && Object.hasOwn(projects, canonicalPath)) {
      return existing
    }
    const eol = existing.includes('\r\n') ? '\r\n' : '\n'
    const separator = existing && !existing.endsWith(eol) ? eol + eol : existing ? eol : ''
    const trustTable = `[projects."${escapeTomlBasicString(canonicalPath)}"]${eol}trust_level = "trusted"${eol}`
    const updated = existing + separator + trustTable
    return isLoadableToml(updated) ? updated : existing
  })
}
