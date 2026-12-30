import { deleteEnvKeys } from '../../shared/runtime/install-sibling-require'
import { removeAppImageRuntimeEnv } from '../pty/shell-startup/appimage-terminal-env'

export type ProviderProcessLaunch = {
  command: string
  args: string[]
  /** Workspace directory used by the provider process itself. */
  cwd?: string
  /** Overlay on the inherited environment. */
  env?: Record<string, string>
  /** Keys stripped after the overlay. */
  envToDelete?: readonly string[]
  /** On macOS the Doubao ACP server can bootstrap a host-wide vendor daemon. */
  sharedDoubaoService?: true
}

export function resolveProviderChildEnv(
  launch: Pick<ProviderProcessLaunch, 'env' | 'envToDelete'>,
  baseEnv: NodeJS.ProcessEnv
): NodeJS.ProcessEnv {
  const childEnv: NodeJS.ProcessEnv = { ...baseEnv }
  // Windows children keep only the first sorted alias, so an inherited `PATH` would shadow an overlaid `Path`.
  deleteEnvKeys(childEnv, [...Object.keys(launch.env ?? {}), ...(launch.envToDelete ?? [])])
  Object.assign(childEnv, launch.env)
  removeAppImageRuntimeEnv(childEnv)
  for (const key of launch.envToDelete ?? []) {
    delete childEnv[key]
  }
  return childEnv
}

export function resolveSupervisedProviderEnv(
  launch: ProviderProcessLaunch,
  baseEnv: NodeJS.ProcessEnv,
  platform: NodeJS.Platform
): NodeJS.ProcessEnv {
  const env = resolveProviderChildEnv(launch, baseEnv)
  delete env.ORCA_PROVIDER_EXEC_SHARED_DOUBAO
  if (platform === 'darwin' && launch.sharedDoubaoService) {
    env.ORCA_PROVIDER_EXEC_SHARED_DOUBAO = '1'
  }
  return env
}
