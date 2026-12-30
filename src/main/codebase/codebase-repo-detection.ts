import { parseCodebaseRemoteUrl, type CodebaseRepoRef } from '../../shared/codebase/codebase-remote'
import { readRemoteUrl } from '../git/remotes/remote-url-probe'
import type { HostedReviewLocalGitOptions } from '../source-control/hosted-review-git-options'

const REPO_REF_CACHE_TTL_MS = 60_000
const MAX_REPO_REF_CACHE_ENTRIES = 256

type CachedRepoRef = {
  ref: CodebaseRepoRef | null
  expiresAt: number
}

const repoRefCache = new Map<string, CachedRepoRef>()

function cacheKey(
  repoPath: string,
  connectionId: string | null | undefined,
  localGitOptions?: HostedReviewLocalGitOptions
): string {
  return JSON.stringify([repoPath, connectionId ?? null, localGitOptions?.wslDistro ?? null])
}

export function clearCodebaseRepoDetectionCache(): void {
  repoRefCache.clear()
}

/**
 * Resolves a repository's ByteDance Codebase identity from its `origin` git remote URL.
 * Purely reads Git config; never invokes `bytedcli`.
 */
export async function getCodebaseRepoRef(
  repoPath: string,
  connectionId?: string | null,
  localGitOptions?: HostedReviewLocalGitOptions
): Promise<CodebaseRepoRef | null> {
  if (!repoPath.trim()) {
    return null
  }
  const key = cacheKey(repoPath, connectionId, localGitOptions)
  const now = Date.now()
  const cached = repoRefCache.get(key)
  if (cached && cached.expiresAt > now) {
    return cached.ref
  }
  try {
    const remoteUrl = await readRemoteUrl(
      {
        repoPath,
        connectionId: connectionId ?? null,
        ...(localGitOptions?.wslDistro ? { wslDistro: localGitOptions.wslDistro } : {}),
        ...(localGitOptions?.admissionTier ? { admissionTier: localGitOptions.admissionTier } : {})
      },
      'origin'
    )
    const ref = parseCodebaseRemoteUrl(remoteUrl)
    repoRefCache.delete(key)
    repoRefCache.set(key, { ref, expiresAt: now + REPO_REF_CACHE_TTL_MS })
    if (repoRefCache.size > MAX_REPO_REF_CACHE_ENTRIES) {
      const oldest = repoRefCache.keys().next().value
      if (oldest !== undefined) {
        repoRefCache.delete(oldest)
      }
    }
    return ref
  } catch {
    return null
  }
}
