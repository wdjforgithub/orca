import { DOUBAO_LAUNCH_SPEC } from '../../doubao/doubao-acp-launch-spec'
import {
  customAcpPermissionValues,
  isDoubaoCustomAcp,
  type CustomAcpAgentConfig
} from '#shared/acp/custom-acp-agents'
import { customAcpAgentIcon } from '#shared/acp/custom-acp-agent-icon'
import { GENERIC_ACP_DIALECT } from '../acp-dialects/acp-dialect'
import { directoryAccountBinding } from './acp-account-binding'
import { writeFolderContextFile } from './acp-folder-context-file'
import type { AcpInstructionsDelivery } from './acp-instructions'
import type { AcpLaunchSpec } from './acp-launch-contract'

// Custom ACP agents have no shared protocol channel for standing instructions; writing them into
// AGENTS.md lets standard ACP harnesses read them at start and compaction while keeping user text.
const deliverCustomAcpInstructions: AcpInstructionsDelivery = {
  eachStart: true,
  launch: async ({ text, cwd }) => {
    const written = await writeFolderContextFile(cwd, 'AGENTS.md', 'custom ACP', text)
    return written ? {} : null
  }
}

/** Compiles a user-defined custom ACP connector config into a standard generic AcpLaunchSpec. */
export function buildCustomAcpLaunchSpec(config: CustomAcpAgentConfig): AcpLaunchSpec {
  const doubao = isDoubaoCustomAcp(config)
  const fullAccessArgs = config.fullAccessArgs ?? []
  const permissionModes = customAcpPermissionValues(config)
  const icon = customAcpAgentIcon(config)
  return {
    agent: config.id,
    displayName: config.name,
    ...(icon ? { iconUrl: icon.url } : {}),
    ...(icon?.monochrome ? { iconMonochrome: true as const } : {}),
    custom: true,
    command: config.command,
    ignoreAgentCommandSetting: true,
    args: ({ fullAccess }) => [
      ...config.args,
      ...(fullAccess && !permissionModes ? fullAccessArgs : [])
    ],
    env: doubao ? { ...config.env, ...DOUBAO_LAUNCH_SPEC.env } : (config.env ?? {}),
    dialect: doubao ? DOUBAO_LAUNCH_SPEC.dialect : GENERIC_ACP_DIALECT,
    loginCommand: config.loginCommand ?? (doubao ? DOUBAO_LAUNCH_SPEC.loginCommand : []),
    account: doubao
      ? DOUBAO_LAUNCH_SPEC.account
      : directoryAccountBinding(
          process.platform === 'win32' ? 'USERPROFILE' : 'HOME',
          (homePath) => homePath
        ),
    installDirectories: () => [],
    ...(permissionModes
      ? {
          permissionModeConfig: {
            ...(doubao ? DOUBAO_LAUNCH_SPEC.permissionModeConfig : {}),
            values: permissionModes
          }
        }
      : {}),
    ...(doubao
      ? { sharedServer: true, sharedToolProcess: DOUBAO_LAUNCH_SPEC.sharedToolProcess }
      : {}),
    modelDiscovery: {
      kind: 'session',
      listingNamesConfiguredModel: false,
      listsOnDemand: true
    },
    keepsEverySession: true,
    instructions: deliverCustomAcpInstructions,
    instructionsInWorkspace: true,
    transcriptImport: null,
    sessionHistory: {
      rowAgents: [],
      rowSessionId: (link) => link.handle.nativeId,
      parseResumeArgs: () => null
    }
  }
}
