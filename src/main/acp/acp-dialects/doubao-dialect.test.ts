import { describe, expect, it } from 'vitest'
import { DOUBAO_ACP_DIALECT } from './doubao-dialect'
import { AcpStructuredOptions } from '../options/acp-structured-options'
import { AcpAgentError } from '../transport/acp-errors'
import { resolveAcpTextTaskAskWrite } from '../launch/acp-launch-permission-modes'
import { buildCustomAcpLaunchSpec } from '../launch/custom-acp-launch-spec'

const DOUBAO_LAUNCH_SPEC = buildCustomAcpLaunchSpec({
  id: 'doubao-acp',
  name: 'Doubao',
  command: 'doubao',
  args: ['acp', 'serve']
})

const DOUBAO_PERMISSIONS_OPTION = {
  id: '_permissions',
  name: 'Permissions',
  type: 'select' as const,
  currentValue: 'ask_always',
  options: [
    { value: 'ask_always', name: 'Ask Always' },
    { value: 'ask_risky', name: 'Ask Risky' },
    { value: 'always_allow', name: 'Always Allow' }
  ]
}

const DOUBAO_MODE_OPTION = {
  id: 'mode',
  name: 'Mode',
  category: 'mode' as const,
  type: 'select' as const,
  currentValue: 'auto',
  options: [
    { value: 'auto', name: 'Auto' },
    { value: 'plan', name: 'Plan' }
  ]
}

const DOUBAO_MODEL_OPTION = {
  id: 'model',
  name: 'Model',
  category: 'model' as const,
  type: 'select' as const,
  currentValue: 'seed-lite-7b',
  options: [
    { value: 'seed-lite-7b', name: 'Doubao 2.1 Lite' },
    { value: 'seed-pro-32b', name: 'Doubao 2.1 Pro' }
  ]
}

const DOUBAO_EFFORT_OPTION = {
  id: 'effort',
  name: 'Reasoning effort',
  category: 'thought_level' as const,
  type: 'select' as const,
  currentValue: 'medium',
  options: [
    { value: 'minimal', name: 'minimal' },
    { value: 'low', name: 'low' },
    { value: 'medium', name: 'medium' },
    { value: 'high', name: 'high' }
  ]
}

describe('DOUBAO_ACP_DIALECT', () => {
  it('keeps permission changes session-scoped and leaves other Custom ACP commands alone', () => {
    expect(DOUBAO_LAUNCH_SPEC.sharedServer).toBe(true)
    expect(DOUBAO_LAUNCH_SPEC.sharedToolProcess?.publishSessionEnv).toBeTypeOf('function')
    expect(DOUBAO_LAUNCH_SPEC.permissionModeConfig?.values).toEqual({
      ask: 'ask_always',
      auto: 'ask_risky',
      'full-access': 'always_allow'
    })
    expect(DOUBAO_LAUNCH_SPEC.args({ fullAccess: true, pluginDirs: [] })).toEqual(['acp', 'serve'])
    const trae = buildCustomAcpLaunchSpec({
      id: 'trae-acp',
      name: 'TRAE ACP',
      command: 'traecli',
      args: ['acp', 'serve']
    })
    expect(trae.sharedServer).toBeUndefined()
    expect(trae.permissionModeConfig).toBeUndefined()
    expect(trae.dialect).not.toBe(DOUBAO_ACP_DIALECT)
  })

  it.each([
    [new AcpAgentError(-32603, 'Internal error', { reason: 'stop_unconfirmed' }), true],
    [new AcpAgentError(-32603, 'This session is HISTORY-ONLY.', null), true],
    [new AcpAgentError(-32603, 'Internal error', { details: 'Session is history-only' }), true],
    [new AcpAgentError(-32901, 'Busy', { reason: 'session_busy' }), false]
  ] as const)('classifies permanent handle loss: %s', (error, poisoned) => {
    expect(DOUBAO_ACP_DIALECT.sessionLost?.(error, 'sid')).toBe(poisoned)
    expect(DOUBAO_ACP_DIALECT.replacesPoisonedSession?.(error, false)).toBe(poisoned)
    expect(DOUBAO_ACP_DIALECT.replacesPoisonedSession?.(error, true)).toBe(poisoned)
  })

  it('resolves permission mode via _permissions without letting current_mode_update overwrite it', () => {
    const options = new AcpStructuredOptions(DOUBAO_ACP_DIALECT)
    const configOptions = [
      DOUBAO_MODE_OPTION,
      DOUBAO_PERMISSIONS_OPTION,
      DOUBAO_MODEL_OPTION,
      DOUBAO_EFFORT_OPTION
    ]
    options.adoptSession({ configOptions }, 'new')

    const values = DOUBAO_LAUNCH_SPEC.permissionModeConfig!.values
    expect(options.permissionConfigId()).toBe('_permissions')
    expect(resolveAcpTextTaskAskWrite(DOUBAO_LAUNCH_SPEC, configOptions)).toEqual({
      configId: '_permissions',
      value: 'ask_always'
    })
    expect(options.reportedPermissionMode(values)).toBe('ask')

    // Doubao emits `current_mode_update` (`auto`/`plan`) separately from `_permissions`.
    options.adoptCurrentMode('plan')
    expect(options.configOptions.find((option) => option.id === 'mode')?.currentValue).toBe('plan')
    expect(options.reportedPermissionMode(values)).toBe('ask')

    options.adoptConfigOptions([
      { ...DOUBAO_PERMISSIONS_OPTION, currentValue: 'ask_risky' },
      DOUBAO_MODEL_OPTION,
      DOUBAO_EFFORT_OPTION
    ])
    expect(options.reportedPermissionMode(values)).toBe('auto')

    options.adoptConfigOptions([
      { ...DOUBAO_PERMISSIONS_OPTION, currentValue: 'always_allow' },
      DOUBAO_MODEL_OPTION,
      DOUBAO_EFFORT_OPTION
    ])
    expect(options.reportedPermissionMode(values)).toBe('full-access')
  })

  it('classifies auth, session lost, busy mode changes, and cleans error prefixes', () => {
    const authErr = new AcpAgentError(
      -32000,
      'Internal error: login_required: 当前未登录，请运行 doubao login 登录'
    )
    expect(DOUBAO_ACP_DIALECT.authenticationRequired?.(authErr)).toBe(true)
    expect(DOUBAO_ACP_DIALECT.promptErrorDetail?.(authErr)).toBe(
      'login_required: 当前未登录，请运行 doubao login 登录'
    )

    const lostErr = new AcpAgentError(-32602, 'Invalid params: session not found: s-123')
    expect(DOUBAO_ACP_DIALECT.sessionLost?.(lostErr, 's-123')).toBe(true)
    expect(DOUBAO_ACP_DIALECT.promptErrorDetail?.(lostErr)).toBe('session not found: s-123')

    const busyErr = new AcpAgentError(-32603, 'Session is busy while request in progress')
    expect(DOUBAO_ACP_DIALECT.modeChangeBusy?.(busyErr)).toBe(true)

    const alreadyOpenErr = new AcpAgentError(-32901, 'The session is busy.', {
      reason: 'session_already_open'
    })
    expect(DOUBAO_ACP_DIALECT.reopenRefusedKeepSession?.(alreadyOpenErr)).toBe(true)
    expect(DOUBAO_ACP_DIALECT.modeChangeBusy?.(alreadyOpenErr)).toBe(false)

    const sessionBusyErr = new AcpAgentError(-32901, 'The session is busy.', {
      reason: 'session_busy'
    })
    expect(DOUBAO_ACP_DIALECT.modeChangeBusy?.(sessionBusyErr)).toBe(true)

    const otherFolderErr = new AcpAgentError(
      -32602,
      'Invalid params: The session belongs to a different working directory.'
    )
    expect(DOUBAO_ACP_DIALECT.sessionInOtherFolder?.(otherFolderErr, 's-123', '/tmp')).toBe(true)

    const notFoundErr = new AcpAgentError(-32002, 'not_found')
    expect(DOUBAO_ACP_DIALECT.sessionLost?.(notFoundErr, 's-123')).toBe(true)
  })
})
