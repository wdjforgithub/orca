import { homedir } from 'node:os'
import { join } from 'node:path'
import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { wrapWindowsBatchHookCommand } from '../agent-hooks/installation/commands/windows-direct-cmd-hook-command'

export const TRAE_HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'Stop'
] as const
export type TraeHookEvent = (typeof TRAE_HOOK_EVENTS)[number]

const SCRIPT_BASE = 'trae-hook'

export function traeHome(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.HOME ?? env.USERPROFILE ?? homedir()
  return env.TRAE_HOME?.trim() || join(home, '.trae')
}

export function traePrivateHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TRAECLI_HOME?.trim() || join(traeHome(env), 'cli')
}

export function getTraeHooksConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(traePrivateHome(env), 'hooks.json')
}

export function getTraeConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(traeHome(env), 'traecli.toml')
}

export function getTraeRemoteHooksConfigPath(remoteHome: string): string {
  return `${remoteHome.replace(/\/+$/, '')}/.trae/cli/hooks.json`
}

export function getTraeManagedScriptFileName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `${SCRIPT_BASE}.cmd` : `${SCRIPT_BASE}.sh`
}

export function getTraePosixManagedScriptFileName(): string {
  return `${SCRIPT_BASE}.sh`
}

export function getTraeManagedScriptPath(scriptFileName = getTraeManagedScriptFileName()): string {
  return join(homedir(), '.orca', 'agent-hooks', scriptFileName)
}

export function getTraeManagedCommand(scriptPath: string): string {
  return process.platform === 'win32'
    ? wrapWindowsBatchHookCommand(scriptPath)
    : wrapPosixHookCommand(scriptPath)
}

export function getTraeRemoteManagedCommand(scriptPath: string): string {
  return wrapPosixHookCommand(scriptPath)
}
