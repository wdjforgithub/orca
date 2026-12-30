// TRAE uses -p for a profile. Only the first positional token can be a subcommand.
const VALUE_FLAGS = new Set([
  '-c',
  '--config',
  '--enable',
  '--disable',
  '--remote',
  '--remote-auth-token-env',
  '--disabled-tool',
  '--allowed-tool',
  '--disallowed-tool',
  '--worktree-base',
  '--worktree-mode',
  '--session-id',
  '--shell-tool-timeout',
  '-i',
  '--image',
  '-m',
  '--model',
  '-p',
  '--profile',
  '--permission-mode',
  '-s',
  '--sandbox',
  '-C',
  '--cd',
  '--add-dir',
  '-a',
  '--ask-for-approval'
])
const HEADLESS = new Set([
  'worktree-apply',
  'backend',
  'image-transport',
  'dashboard',
  'exec',
  'e',
  'review',
  'login',
  'update',
  'release-notes',
  'logout',
  'mcp',
  'plugin',
  'connector',
  'channel',
  'acp',
  'app-server',
  'remote-control',
  'completion',
  'sandbox',
  'debug',
  'models',
  'apply',
  'a',
  'archive',
  'migrate-rollouts',
  'queue',
  'delete',
  'unarchive',
  'exec-server',
  'features',
  'doctor',
  'migrate',
  'help',
  '--acp',
  '-h',
  '--help',
  '-V',
  '--version'
])

export function isTraeNonInteractiveCommand(tokens: readonly string[]): boolean {
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!
    if (HEADLESS.has(token)) {
      return true
    }
    if (token === '--' || !token.startsWith('-')) {
      return false
    }
    if (VALUE_FLAGS.has(token)) {
      i++
    } else if (
      ['-w', '--worktree', '--resume'].includes(token) &&
      !tokens[i + 1]?.startsWith('-')
    ) {
      i++
    }
  }
  return false
}
