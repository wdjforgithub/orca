import { parseCodebaseRemoteUrl, type CodebaseRepoRef } from '../../shared/codebase/codebase-remote'
import { readRemoteUrl } from '../git/remotes/remote-url-probe'
import type { HostedReviewLocalGitOptions } from '../source-control/hosted-review-git-options'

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
    return parseCodebaseRemoteUrl(remoteUrl)
  } catch {
    return null
  }
}
