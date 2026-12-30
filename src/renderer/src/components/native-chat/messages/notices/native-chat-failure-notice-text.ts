import type { Translate } from '@/i18n/use-translate'
import type { AgentSessionFailureFact } from '../../../../../../shared/agent-session/failures/agent-session-failure'
import {
  agentCliInstallationFailureWords,
  sayAgentSessionFailureEnglish
} from '../../../../../../shared/agent-session/failures/agent-session-failure-copy'
import { agentSessionFailureSentence } from '../../../../../../shared/agent-session/failures/agent-session-failure-words'
import { structuredAgentSessionHostPlace } from '../../pane/ownership/use-structured-agent-session-host-label'
import { agentSessionGoalControlWords } from '../../session/goals/agent-session-goal-control-words'
import { agentSessionRestartNoteText } from './agent-session-restart-note-text'
import { sayAgentSessionFailureTranslated } from './agent-session-failure-words-text'

const REWORDABLE_FAILURE_KINDS: ReadonlySet<AgentSessionFailureFact['kind']> = new Set([
  'notSignedIn',
  'antigravityAuthUnreachable',
  'autoPermissionUnavailable',
  'savedConversationMissing',
  'claudeBackgroundSessionOwned',
  'pluginInputRequired',
  'modelUnavailable',
  'providerUnavailable',
  'providerExited',
  'providerSafetyStopped',
  'providerResponseFailed',
  'permissionCheckUnavailable',
  'sessionRestoredWithHistory',
  'sessionReplacedForMcpServers'
])

const FAILURE_SURFACES = ['row', 'rejection'] as const

export function nativeChatFailureNoticeText({
  text,
  failure,
  agentName,
  hostAgentName,
  hostLabel,
  remoteHost,
  wslDistro,
  t
}: {
  text: string
  failure: AgentSessionFailureFact | undefined
  agentName?: string
  hostAgentName?: string
  hostLabel: string | null
  remoteHost: boolean
  wslDistro?: string | null
  t: Translate
}): string {
  if (failure) {
    // Reword only text fully described by its fact; other host text may carry command advice.
    const matchingSurface = () =>
      FAILURE_SURFACES.find(
        (surface) =>
          text ===
            agentSessionFailureSentence(failure, surface, {
              agentName: hostAgentName ?? agentName
            }) ||
          (agentName !== hostAgentName &&
            text === agentSessionFailureSentence(failure, surface, { agentName }))
      )
    if (REWORDABLE_FAILURE_KINDS.has(failure.kind)) {
      const factSurface = matchingSurface()
      if (factSurface) {
        return agentSessionFailureSentence(
          failure,
          factSurface,
          { agentName },
          sayAgentSessionFailureTranslated
        )
      }
    }
    // The host can't tell it's a WSL host; name the distro only over its plain not-installed words.
    if (failure.kind === 'cliMissing' && wslDistro) {
      const wslMissingSurface = matchingSurface()
      if (wslMissingSurface) {
        return agentSessionFailureSentence(
          failure,
          wslMissingSurface,
          { agentName, wslDistro },
          sayAgentSessionFailureTranslated
        )
      }
    }
    // The host calls itself this computer; a too-old CLI's words name the host as this reader does.
    if (
      failure.kind === 'startFailed' &&
      agentCliInstallationFailureWords(failure.refusal, sayAgentSessionFailureEnglish)
    ) {
      const cliTooOldSurface = matchingSurface()
      if (cliTooOldSurface) {
        return agentSessionFailureSentence(
          failure,
          cliTooOldSurface,
          { agentName, hostName: structuredAgentSessionHostPlace(remoteHost, hostLabel, t) },
          sayAgentSessionFailureTranslated
        )
      }
    }
  }
  return agentSessionRestartNoteText(text, t) ?? agentSessionGoalControlWords(text)
}
