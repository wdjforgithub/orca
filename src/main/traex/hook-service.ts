import { existsSync, readFileSync, rmSync } from 'node:fs'
import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { errorMessage } from '../../shared/errors/error-message'
import { buildWindowsAgentHookCurlPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import { readHooksJsonWithRaw } from '../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import {
  readHooksJsonRemoteWithRaw,
  writeHooksJsonRemote
} from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'
import { buildPosixAgentHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import {
  getTraeConfigPath,
  getTraeHooksConfigPath,
  getTraeManagedCommand,
  getTraeRemoteManagedCommand,
  getTraeManagedScriptFileName,
  getTraeManagedScriptPath,
  getTraePosixManagedScriptFileName,
  getTraeRemoteHooksConfigPath,
  TRAE_HOOK_EVENTS
} from './hook-settings'
import {
  applyTraeManagedHooks,
  removeTraeManagedHooks,
  traeManagedHookEvents,
  type TraeHooksConfig
} from './trae-hook-config'
import { grantTraeHookTrust } from './trae-hook-trust'

function getManagedScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookCurlPostCommand('trae'),
      'exit /b 0',
      ''
    ].join('\r\n')
  }
  return [
    '#!/bin/sh',
    ...buildPosixHookPayloadCapture(),
    ...buildPosixHookSpoolLines('trae'),
    'if [ -n "$ORCA_AGENT_HOOK_ENDPOINT" ] && [ -r "$ORCA_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$ORCA_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$ORCA_AGENT_HOOK_PORT" ] || [ -z "$ORCA_AGENT_HOOK_TOKEN" ] || [ -z "$ORCA_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    ...buildPosixAgentHookPostCommand('trae').map((line, index, lines) =>
      index === lines.length - 1 ? `${line} >/dev/null 2>&1 || spool_hook_event` : line
    ),
    'exit 0',
    ''
  ].join('\n')
}

function traeHookError(configPath: string, detail: string): AgentHookInstallStatus {
  return { agent: 'trae', state: 'error', configPath, managedHooksPresent: false, detail }
}

function buildStatus(
  config: TraeHooksConfig,
  configPath: string,
  scriptFileName: string,
  scriptPresent = existsSync(getTraeManagedScriptPath(scriptFileName))
): AgentHookInstallStatus {
  const present = traeManagedHookEvents(config, scriptFileName)
  const missing = TRAE_HOOK_EVENTS.filter((event) => !present.has(event))
  if (missing.length === 0 && scriptPresent) {
    return {
      agent: 'trae',
      state: 'installed',
      configPath,
      managedHooksPresent: true,
      detail: null
    }
  }
  if (present.size === 0 && !scriptPresent) {
    return {
      agent: 'trae',
      state: 'not_installed',
      configPath,
      managedHooksPresent: false,
      detail: null
    }
  }
  return {
    agent: 'trae',
    state: 'partial',
    configPath,
    managedHooksPresent: present.size > 0 || scriptPresent,
    detail: [
      present.size > 0 && !scriptPresent ? 'Managed hook script missing' : '',
      missing.length > 0 ? `Managed hook missing for events: ${missing.join(', ')}` : ''
    ]
      .filter(Boolean)
      .join('; ')
  }
}

function hasTraeHookTrustEntries(configPath: string, hooksPath: string): boolean {
  try {
    const text = readFileSync(configPath, 'utf8')
    const canonical = hooksPath.replaceAll('\\', '/')
    return (
      text.includes('hooks.state') &&
      text.includes(canonical) &&
      TRAE_HOOK_EVENTS.every((event) =>
        text.includes(`:${event.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()}:0:`)
      )
    )
  } catch {
    return false
  }
}

export class TraeHookService {
  async refreshManagedScripts(): Promise<void> {
    await refreshManagedScriptIfPresent(getTraeManagedScriptPath(), getManagedScript())
  }

  getStatus(): AgentHookInstallStatus {
    const configPath = getTraeHooksConfigPath()
    const snapshot = readHooksJsonWithRaw(configPath)
    if (!snapshot.config) {
      return traeHookError(configPath, 'Could not parse Trae hooks.json')
    }
    return buildStatus(snapshot.config, configPath, getTraeManagedScriptFileName())
  }

  async install(): Promise<AgentHookInstallStatus> {
    const configPath = getTraeHooksConfigPath()
    const snapshot = readHooksJsonWithRaw(configPath)
    if (!snapshot.config) {
      return traeHookError(configPath, 'Could not parse Trae hooks.json')
    }
    const scriptPath = getTraeManagedScriptPath()
    const scriptFileName = getTraeManagedScriptFileName()
    const command = getTraeManagedCommand(scriptPath)
    const next = applyTraeManagedHooks(snapshot.config, TRAE_HOOK_EVENTS, command, scriptFileName)
    const serialized = `${JSON.stringify(next, null, 2)}\n`
    const changed = snapshot.raw !== serialized
    writeManagedScript(scriptPath, getManagedScript())
    if (changed) {
      writeHooksJson(configPath, next, { serialized })
    }
    const status = buildStatus(next, configPath, scriptFileName)
    if (changed || !hasTraeHookTrustEntries(getTraeConfigPath(), configPath)) {
      const trust = await grantTraeHookTrust({
        command,
        expectedEvents: TRAE_HOOK_EVENTS.length
      })
      if (!trust.granted) {
        return {
          ...status,
          state: 'partial',
          detail: `Managed Trae hooks are not trusted: ${trust.detail ?? 'unknown error'}`
        }
      }
    }
    return status
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const remoteConfigPath = getTraeRemoteHooksConfigPath(remoteHome)
    const remoteScriptFileName = getTraePosixManagedScriptFileName()
    const remoteScriptPath = `${remoteHome.replace(/\/+$/, '')}/.orca/agent-hooks/${remoteScriptFileName}`
    let snapshot: Awaited<ReturnType<typeof readHooksJsonRemoteWithRaw>>
    try {
      snapshot = await readHooksJsonRemoteWithRaw(sftp, remoteConfigPath)
    } catch (error) {
      return traeHookError(remoteConfigPath, errorMessage(error))
    }
    if (!snapshot.config) {
      return traeHookError(remoteConfigPath, 'Could not parse remote Trae hooks.json')
    }
    const command = getTraeRemoteManagedCommand(remoteScriptPath)
    const next = applyTraeManagedHooks(
      snapshot.config,
      TRAE_HOOK_EVENTS,
      command,
      remoteScriptFileName
    )
    await writeManagedScriptRemote(sftp, remoteScriptPath, getManagedScript('posix'))
    await writeHooksJsonRemote(sftp, remoteConfigPath, next)
    return buildStatus(next, remoteConfigPath, remoteScriptFileName, true)
  }

  remove(): AgentHookInstallStatus {
    const configPath = getTraeHooksConfigPath()
    const snapshot = readHooksJsonWithRaw(configPath)
    if (!snapshot.config) {
      return traeHookError(configPath, 'Could not parse Trae hooks.json')
    }
    const { config: next, changed } = removeTraeManagedHooks(
      snapshot.config,
      getTraeManagedScriptFileName()
    )
    if (changed) {
      writeHooksJson(configPath, next)
    }
    rmSync(getTraeManagedScriptPath(), { force: true })
    return buildStatus(next, configPath, getTraeManagedScriptFileName(), false)
  }
}

export const traeHookService = new TraeHookService()
