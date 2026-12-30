import { doubaoLoginRequired } from '#shared/agent-launch/installation/doubao-sign-in-status'
import type { AcpDialect } from './acp-dialect'
import { acpErrorDataWords, AcpAgentError } from '../transport/acp-errors'

const DOUBAO_AUTH_PATTERN =
  /login_required|doubao login|not signed in|authentication required|unauthorized|\u8bf7.*\u767b\u5f55/i

const DOUBAO_SESSION_LOST_PATTERN = /session not found|unknown session|session.*does not exist/i

const DOUBAO_MODE_BUSY_PATTERN =
  /busy|configuring|in progress|already running|cannot change.*during/i

const DOUBAO_ERROR_PREFIX = /^(?:Internal error:\s*)?(?:Invalid params:\s*)?/i

function doubaoErrorMessage(error: AcpAgentError): string {
  return [error.message, acpErrorDataWords(error.data)].filter(Boolean).join(': ')
}

function doubaoErrorReason(data: unknown): string | undefined {
  return typeof data === 'object' &&
    data !== null &&
    'reason' in data &&
    typeof data.reason === 'string'
    ? data.reason
    : undefined
}

function isDoubaoHistoryOnlyError(error: Error): boolean {
  return (
    error instanceof AcpAgentError &&
    (doubaoErrorReason(error.data) === 'stop_unconfirmed' ||
      /history-only/i.test(doubaoErrorMessage(error)))
  )
}

export const DOUBAO_ACP_DIALECT: AcpDialect = {
  // Doubao allows five seconds for prompt_cleanup before it confirms cancellation.
  steerCancelGraceMs: 8_000,
  replacesPoisonedSession: isDoubaoHistoryOnlyError,
  interactionModes: { default: 'auto', plan: 'plan', useSetMode: true },
  structuredPlanTasks: true,
  // Permissions are independent of the advertised auto and plan interaction modes.
  permissionConfig: { defaultId: '_permissions' },
  // Doubao ACP accepts `text` and `resource_link` prompt blocks; image blocks fail with Invalid params.
  linksFileMentions: true,
  dropsPromptImages: true,
  authenticationRequired: (error) => {
    const message = doubaoErrorMessage(error)
    return DOUBAO_AUTH_PATTERN.test(message) || doubaoLoginRequired(message)
  },
  sessionInOtherFolder: (error) =>
    /belongs to a different working directory/i.test(doubaoErrorMessage(error)),
  reopenRefusedKeepSession: (error) => doubaoErrorReason(error.data) === 'session_already_open',
  sessionLost: (error) =>
    error.code === -32002 ||
    isDoubaoHistoryOnlyError(error) ||
    DOUBAO_SESSION_LOST_PATTERN.test(doubaoErrorMessage(error)),
  modeChangeBusy: (error) => {
    const reason = doubaoErrorReason(error.data)
    if (reason === 'session_already_open') {
      return false
    }
    return error.code === -32901 || DOUBAO_MODE_BUSY_PATTERN.test(doubaoErrorMessage(error))
  },
  promptErrorDetail: (error) => {
    const cleaned = doubaoErrorMessage(error).replace(DOUBAO_ERROR_PREFIX, '').trim()
    return cleaned || undefined
  }
}
