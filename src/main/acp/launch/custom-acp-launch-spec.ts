import { DOUBAO_ACP_DIALECT } from '../acp-dialects/doubao-dialect'
import { publishDoubaoSessionToolEnv } from '../../doubao/doubao-session-tool-env'
import { ORCA_SHARED_TOOL_PROCESS_PROVIDER_ENV } from '#shared/agent-session/lifecycle/launch/agent-session-caller-env'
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
    env: doubao
      ? {
          DOUBAO_CLI_NO_UPDATE_CHECK: '1',
          ...config.env,
          [ORCA_SHARED_TOOL_PROCESS_PROVIDER_ENV]: 'doubao'
        }
      : (config.env ?? {}),
    dialect: doubao ? DOUBAO_ACP_DIALECT : GENERIC_ACP_DIALECT,
    loginCommand: config.loginCommand ?? [],
    account: directoryAccountBinding(
      process.platform === 'win32' ? 'USERPROFILE' : 'HOME',
      (homePath) => homePath
    ),
    installDirectories: () => [],
    ...(permissionModes
      ? {
          permissionModeConfig: {
            values: permissionModes,
            ...(doubao ? { fullAccessAnswersRequests: true, reopenReportsEnforcedMode: true } : {})
          }
        }
      : {}),
    ...(doubao
      ? {
          sharedServer: true,
          sharedToolProcess: {
            publishSessionEnv: publishDoubaoSessionToolEnv,
            sessionEnvGap: async () => null
          }
        }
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
