import type { PRInfo } from '../../shared/github/pull-requests/pull-request-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { HostedReviewInfo } from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { isCodebaseUrl } from '../../shared/codebase/codebase-remote'
import { HOST_PR_BACKFILL_TTL_MS } from '../github/pull-requests/refresh/host-pr-cache-read'
import {
  recordHostPROutcome,
  type HostPRCacheStore
} from '../github/pull-requests/refresh/host-pr-cache-recording'
import { noteMainRecordedPREntry } from '../github/pull-requests/refresh/main-recorded-pr-entries'

export type OptionalCodebasePRCacheStore = Pick<HostPRCacheStore, 'getGitHubCache'> &
  Partial<Pick<HostPRCacheStore, 'setGitHubCache'>> & {
    getRepos?: () => Repo[]
  }

export function isWritableCodebasePRCacheStore(
  store: OptionalCodebasePRCacheStore
): store is HostPRCacheStore & { getRepos?: () => Repo[] } {
  return typeof store.setGitHubCache === 'function'
}

export function normalizeCodebaseHeadOid(head: string | null | undefined): string | null {
  const trimmed = head?.trim().toLowerCase() ?? ''
  return trimmed.length > 0 ? trimmed : null
}

export function isCodebaseCacheEntryFreshOrFinal(
  entry: { data: PRInfo | null; fetchedAt: number } | undefined,
  head: string | null,
  attemptedAt: number | undefined,
  at: number
): boolean {
  if (entry?.data?.state === 'merged' && head) {
    const matchesHead =
      entry.data.headSha?.trim().toLowerCase() === head ||
      entry.data.confirmedContainedHeadOid?.trim().toLowerCase() === head
    if (matchesHead) {
      return true
    }
  }
  if (entry && Number.isFinite(entry.fetchedAt) && at - entry.fetchedAt < HOST_PR_BACKFILL_TTL_MS) {
    const staleMergedHead =
      entry.data?.state === 'merged' &&
      head !== null &&
      entry.data.headSha?.trim().toLowerCase() !== head &&
      entry.data.confirmedContainedHeadOid?.trim().toLowerCase() !== head
    if (!staleMergedHead) {
      return true
    }
  }
  return attemptedAt !== undefined && at - attemptedAt < HOST_PR_BACKFILL_TTL_MS
}

export function codebaseBackfillSortAt(
  entry: { fetchedAt: number } | undefined,
  attemptedAt: number | undefined
): number {
  const fetchedAt = entry && Number.isFinite(entry.fetchedAt) ? entry.fetchedAt : -Infinity
  return Math.max(fetchedAt, attemptedAt ?? -Infinity)
}

/**
 * Mirrors a served Codebase hosted-review read into main's persisted PR cache so sidebar
 * reads keep workspace cleanup and `worktree.ps` warm without extra `bytedcli` calls.
 */
export function recordCodebaseHostedReviewToPRCache(args: {
  store: OptionalCodebasePRCacheStore
  repo: Repo
  branch: string
  review: HostedReviewInfo | null
  currentHeadOid?: string | null
  now?: () => number
}): void {
  const { store, repo, branch, review, currentHeadOid } = args
  if (!isWritableCodebasePRCacheStore(store) || !review || !isCodebaseUrl(review.url)) {
    return
  }
  const fetchedAt = (args.now ?? Date.now)()
  const pr: PRInfo = {
    number: review.number,
    title: review.title,
    state: review.state,
    url: review.url,
    checksStatus: review.status,
    updatedAt: review.updatedAt,
    mergeable: review.mergeable,
    ...(review.autoMergeEnabled !== undefined ? { autoMergeEnabled: review.autoMergeEnabled } : {}),
    ...(review.headSha ? { headSha: review.headSha } : {}),
    ...(review.confirmedContainedHeadOid
      ? { confirmedContainedHeadOid: review.confirmedContainedHeadOid }
      : {}),
    ...(review.baseRefName ? { baseRefName: review.baseRefName } : {})
  }
  const before = store.getGitHubCache()
  const key = recordHostPROutcome(
    store,
    repo,
    branch,
    { kind: 'found', pr, fetchedAt },
    { currentHeadOid: currentHeadOid ?? null }
  )
  const after = store.getGitHubCache()
  const afterEntry = key ? after.pr[key] : undefined
  if (key && afterEntry && after !== before) {
    noteMainRecordedPREntry(store, key, afterEntry.fetchedAt)
  }
}
