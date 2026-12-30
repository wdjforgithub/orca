import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { AiVaultAgentSource } from '../ai-vault/discovery/session-scanner-agent-sources'

export function traexPrivateHome(env: NodeJS.ProcessEnv): string {
  const home = env.HOME ?? env.USERPROFILE ?? homedir()
  return env.TRAECLI_HOME?.trim() || join(env.TRAE_HOME?.trim() || join(home, '.trae'), 'cli')
}

export const TRAEX_AI_VAULT_SOURCE: AiVaultAgentSource = {
  rootDirs: (options, wslHomeDirs) => [
    options.traeSessionsDir ?? join(traexPrivateHome(process.env), 'sessions'),
    ...wslHomeDirs.map((homeDir) => join(homeDir, '.trae', 'cli', 'sessions'))
  ],
  extensions: ['.jsonl'],
  filePredicate: (filePath) => basename(filePath).startsWith('rollout-')
}
