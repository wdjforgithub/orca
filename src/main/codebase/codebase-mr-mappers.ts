import type { CodebaseMRInfo } from '../../shared/codebase/codebase-remote'
import type { PRInfo } from '../../shared/github/pull-requests/pull-request-types'
import type { PRSnapshotReply } from '../../shared/github/pull-requests/refresh/pull-request-refresh-types'
import type { HostedReviewInfo } from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { lookupCodebaseMRForBranch, type CodebaseMRBranchLookupArgs } from './codebase-mr-lookup'

export function mapCodebaseMRToPRInfo(mr: CodebaseMRInfo): PRInfo {
  return {
    number: mr.number,
    title: mr.title,
    state: mr.state,
    url: mr.url,
    checksStatus: 'neutral',
    updatedAt: mr.updatedAt,
    mergeable: 'UNKNOWN',
    ...(mr.autoMerge !== undefined ? { autoMergeEnabled: mr.autoMerge } : {}),
    ...(mr.headSha ? { headSha: mr.headSha } : {}),
    ...(mr.confirmedContainedHeadOid
      ? { confirmedContainedHeadOid: mr.confirmedContainedHeadOid }
      : {}),
    ...(mr.targetBranch ? { baseRefName: mr.targetBranch } : {}),
    ...(mr.sourceBranch ? { headRefName: mr.sourceBranch } : {})
  }
}

export function mapCodebaseMRToHostedReview(mr: CodebaseMRInfo): HostedReviewInfo {
  return {
    // Reuse GitLab MR presentation (`!number`, MR icon, MR labels) with Codebase URL; write actions stay gated off.
    provider: 'gitlab',
    number: mr.number,
    title: mr.title,
    state: mr.state,
    url: mr.url,
    status: 'neutral',
    updatedAt: mr.updatedAt,
    mergeable: 'UNKNOWN',
    ...(mr.autoMerge !== undefined ? { autoMergeEnabled: mr.autoMerge } : {}),
    ...(mr.headSha ? { headSha: mr.headSha } : {}),
    ...(mr.confirmedContainedHeadOid
      ? { confirmedContainedHeadOid: mr.confirmedContainedHeadOid }
      : {}),
    ...(mr.targetBranch ? { baseRefName: mr.targetBranch } : {})
  }
}

/** Cleanup/PR-cache snapshot reply; preserves fail-closed `upstream-error` so cached answers are never wiped on CLI errors. */
export async function getCodebasePRSnapshotForBranch(
  args: CodebaseMRBranchLookupArgs,
  now: () => number = Date.now
): Promise<PRSnapshotReply> {
  const outcome = await lookupCodebaseMRForBranch(args)
  const fetchedAt = now()
  if (outcome.kind === 'found') {
    return {
      kind: 'found',
      pr: mapCodebaseMRToPRInfo(outcome.mr),
      fetchedAt
    }
  }
  if (outcome.kind === 'not-found') {
    return { kind: 'no-pr', fetchedAt }
  }
  return {
    kind: 'upstream-error',
    errorType:
      outcome.reason === 'auth_required'
        ? 'auth'
        : outcome.reason === 'not_installed'
          ? 'gh_unavailable'
          : 'network',
    message: outcome.message,
    fetchedAt
  }
}

/** Hosted-review read for UI sidebar/worktree cards; gracefully degrades to `null` when bytedcli is absent or unauthenticated. */
export async function getCodebaseHostedReviewForBranch(
  args: CodebaseMRBranchLookupArgs
): Promise<HostedReviewInfo | null> {
  const outcome = await lookupCodebaseMRForBranch(args)
  if (outcome.kind === 'found') {
    return mapCodebaseMRToHostedReview(outcome.mr)
  }
  if (outcome.kind === 'not-found') {
    return null
  }
  if (
    outcome.reason === 'not_installed' ||
    outcome.reason === 'auth_required' ||
    outcome.reason === 'aborted'
  ) {
    return null
  }
  throw new Error(`Codebase MR lookup failed (${outcome.reason}): ${outcome.message}`)
}
