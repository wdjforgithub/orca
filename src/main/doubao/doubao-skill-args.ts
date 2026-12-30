import { homedir } from 'node:os'
import { resolve } from 'node:path'

// Resolve before pooling. Relative paths are per-worktree, while the shared process starts in HOME.
export function doubaoSkillArgs(
  args: readonly string[],
  cwd: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  keepOthers = false
): string[] {
  const result: string[] = []
  const home = env.HOME || env.USERPROFILE || homedir()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') {
      if (keepOthers) {
        result.push(...args.slice(i))
      }
      break
    }
    if (arg !== '--skill-dir' && !arg.startsWith('--skill-dir=')) {
      if (keepOthers) {
        result.push(arg)
      }
      continue
    }
    const path = arg === '--skill-dir' ? args[++i] : arg.slice('--skill-dir='.length)
    if (!path?.trim() || path.startsWith('-')) {
      throw new Error('Doubao --skill-dir requires a directory')
    }
    const expanded =
      path === '~' || path.startsWith('~/') || path.startsWith('~\\')
        ? resolve(home, path.slice(2))
        : resolve(cwd || home, path)
    result.push('--skill-dir', expanded)
  }
  return result
}
