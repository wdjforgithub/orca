import {
  getRepoExecutionHostId,
  getRepoRoutingConnectionId,
  isRepoOnCatalogHost
} from '../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../shared/repository/repo-kind'
import type { Repo } from '../../shared/repository/repo-types'
import { withOwnerRepos } from '../../shared/sidebar-list/feed-facts/workspace-rows'
import { composeWorktreeId, splitWorktreeId } from '../../shared/worktree/id'
import type { CodebaseRepoRef } from '../../shared/codebase/codebase-remote'
import {
  HOST_PR_BACKFILL_MAX_PER_RUN,
  noteBoundedBackfillTime,
  takeBoundedUnblockedBackfillTargets,
  waitBoundedBackfill,
  type HostPRBackfillRuntime,
  type HostPRBackfillWorktree
} from '../github/pull-requests/refresh/host-pr-cache-read'
import {
  hostPRCacheKey,
  recordHostPROutcome,
  type HostPRCacheStore
} from '../github/pull-requests/refresh/host-pr-cache-recording'
import { noteMainRecordedPREntry } from '../github/pull-requests/refresh/main-recorded-pr-entries'
import { listRepoWorktreeGraph } from '../workspaces/catalog/repo-worktrees'
import { getCodebasePRSnapshotForBranch } from './codebase-mr-mappers'
import { getCodebaseRepoRef } from './codebase-repo-detection'
import {
  codebaseBackfillSortAt,
  isCodebaseCacheEntryFreshOrFinal,
  isWritableCodebasePRCacheStore,
  normalizeCodebaseHeadOid,
  type OptionalCodebasePRCacheStore
} from './codebase-cleanup-cache-sync'

export { recordCodebaseHostedReviewToPRCache } from './codebase-cleanup-cache-sync'
export type { OptionalCodebasePRCacheStore } from './codebase-cleanup-cache-sync'

const CODEBASE_BACKFILL_CONCURRENCY = 2

export type CodebaseCleanupBackfillRuntime = Partial<
  Pick<HostPRBackfillRuntime, 'listHostPRCacheWorktrees'>
>

type StoreBackfillState = {
  attemptedAt: Map<string, number>
  inFlight: Map<string, Promise<void>>
}

type CodebaseBackfillTarget = {
  attemptKey: string
  cacheKey: string
  repo: Repo
  codebaseRepo: CodebaseRepoRef
  branch: string
  head: string | null
  linkedMRNumber: number | null
}

const stateByStore = new WeakMap<HostPRCacheStore, StoreBackfillState>()

function getStoreState(store: HostPRCacheStore): StoreBackfillState {
  let state = stateByStore.get(store)
  if (!state) {
    state = { attemptedAt: new Map(), inFlight: new Map() }
    stateByStore.set(store, state)
  }
  return state
}

async function resolveCandidateWorktrees(args: {
  store: HostPRCacheStore & { getRepos?: () => Repo[] }
  runtime?: CodebaseCleanupBackfillRuntime | null
  targetIds?: readonly string[]
}): Promise<{
  worktrees: readonly HostPRBackfillWorktree[]
  repos: readonly Repo[]
  codebaseRepoByRepoId: Map<string, CodebaseRepoRef>
}> {
  const { store, runtime, targetIds } = args
  let listedWorktrees: HostPRBackfillWorktree[] = []
  const repoMap = new Map<string, Repo>()

  if (typeof runtime?.listHostPRCacheWorktrees === 'function') {
    const listed = await runtime.listHostPRCacheWorktrees(targetIds)
    listedWorktrees = [...listed.worktrees]
    for (const repo of listed.repos) {
      repoMap.set(repo.id, repo)
    }
  }

  // Targeted listHostPRCacheWorktrees skips unlinked non-GitHub rows; resolve missing targets for Codebase repos directly.
  if (targetIds && targetIds.length > 0 && typeof store.getRepos === 'function') {
    const listedIds = new Set(listedWorktrees.map((worktree) => worktree.id))
    const missingRepoIds = new Set(
      targetIds
        .filter((id) => !listedIds.has(id))
        .map((id) => splitWorktreeId(id)?.repoId)
        .filter((repoId): repoId is string => Boolean(repoId))
    )
    for (const repo of store.getRepos()) {
      if (!missingRepoIds.has(repo.id) || isFolderRepo(repo) || !isRepoOnCatalogHost(repo)) {
        continue
      }
      const ref = await getCodebaseRepoRef(repo.path, getRepoRoutingConnectionId(repo))
      if (!ref) {
        continue
      }
      repoMap.set(repo.id, repo)
      const graph = await listRepoWorktreeGraph(repo).catch(() => [])
      const hostId = getRepoExecutionHostId(repo)
      for (const wt of graph) {
        const id = composeWorktreeId(repo.id, wt.path)
        if (!listedIds.has(id)) {
          listedWorktrees.push({
            id,
            repoId: repo.id,
            hostId,
            branch: wt.branch,
            head: wt.head,
            linkedPR: null,
            isMainWorktree: wt.isMainWorktree,
            isBare: wt.isBare
          })
          listedIds.add(id)
        }
      }
    }
  }

  const codebaseRepoByRepoId = new Map<string, CodebaseRepoRef>()
  for (const repo of repoMap.values()) {
    if (isFolderRepo(repo) || !isRepoOnCatalogHost(repo)) {
      continue
    }
    const ref = await getCodebaseRepoRef(repo.path, getRepoRoutingConnectionId(repo))
    if (ref) {
      codebaseRepoByRepoId.set(repo.id, ref)
    }
  }

  return {
    worktrees: listedWorktrees,
    repos: [...repoMap.values()],
    codebaseRepoByRepoId
  }
}

/**
 * Refreshes stale or missing Codebase (`code.byted.org`) MR entries in the host PR cache before
 * workspace cleanup scans evaluate `merged` and `open-pr` rules.
 */
export async function backfillCodebaseCleanupPRCache(args: {
  store: OptionalCodebasePRCacheStore
  runtime?: CodebaseCleanupBackfillRuntime | null
  worktreeId?: string
  worktreeIds?: readonly string[]
  signal?: AbortSignal
  now?: () => number
}): Promise<void> {
  const { store, runtime, worktreeId, worktreeIds, signal } = args
  if (signal?.aborted || !isWritableCodebasePRCacheStore(store)) {
    return
  }
  const now = args.now ?? Date.now
  const targetIds = worktreeId ? [worktreeId] : worktreeIds
  const targetIdSet = targetIds ? new Set(targetIds) : null
  const state = getStoreState(store)

  const run = (async () => {
    const { worktrees, repos, codebaseRepoByRepoId } = await resolveCandidateWorktrees({
      store,
      runtime,
      targetIds
    })
    if (signal?.aborted || codebaseRepoByRepoId.size === 0) {
      return
    }

    const at = now()
    const prCache = store.getGitHubCache().pr
    const candidates: { sortAt: number; target: CodebaseBackfillTarget }[] = []
    const pending: Promise<void>[] = []
    const seen = new Set<string>()

    for (const { worktree, repo } of withOwnerRepos(worktrees, repos)) {
      if (signal?.aborted) {
        break
      }
      if (
        !repo ||
        isFolderRepo(repo) ||
        !isRepoOnCatalogHost(repo) ||
        worktree.isMainWorktree ||
        worktree.isBare === true ||
        (targetIdSet && !targetIdSet.has(worktree.id))
      ) {
        continue
      }
      const codebaseRepo = codebaseRepoByRepoId.get(repo.id)
      if (!codebaseRepo) {
        continue
      }
      const branch = worktree.branch.replace(/^refs\/heads\//, '').trim()
      if (!branch) {
        continue
      }
      const key = hostPRCacheKey(repo, branch)
      if (!key) {
        continue
      }
      const head = normalizeCodebaseHeadOid(worktree.head)
      const attemptKey = `${key}\0${head ?? ''}`
      if (seen.has(attemptKey)) {
        continue
      }
      seen.add(attemptKey)

      const running = state.inFlight.get(attemptKey)
      if (running) {
        pending.push(running)
        continue
      }
      const entry = prCache[key]
      const attempted = state.attemptedAt.get(attemptKey)
      if (isCodebaseCacheEntryFreshOrFinal(entry, head, attempted, at)) {
        continue
      }

      const linkedMRNumber =
        typeof worktree.linkedPR === 'number' &&
        Number.isSafeInteger(worktree.linkedPR) &&
        worktree.linkedPR > 0
          ? worktree.linkedPR
          : null

      candidates.push({
        sortAt: codebaseBackfillSortAt(entry, attempted),
        target: {
          attemptKey,
          cacheKey: key,
          repo,
          codebaseRepo,
          branch,
          head,
          linkedMRNumber
        }
      })
    }

    const selected = takeBoundedUnblockedBackfillTargets(
      candidates,
      HOST_PR_BACKFILL_MAX_PER_RUN,
      signal
    )
    const targets = selected instanceof Promise ? await selected : selected

    let next = 0
    const worker = async (): Promise<void> => {
      while (next < targets.length && !signal?.aborted) {
        const target = targets[next++]!
        const running = state.inFlight.get(target.attemptKey)
        if (running) {
          await running
          continue
        }
        const currentAt = now()
        if (
          isCodebaseCacheEntryFreshOrFinal(
            store.getGitHubCache().pr[target.cacheKey],
            target.head,
            state.attemptedAt.get(target.attemptKey),
            currentAt
          )
        ) {
          continue
        }
        noteBoundedBackfillTime(state.attemptedAt, target.attemptKey, currentAt)

        const read = (async () => {
          const outcome = await getCodebasePRSnapshotForBranch(
            {
              repoPath: target.repo.path,
              repo: target.codebaseRepo,
              branch: target.branch,
              linkedMRNumber: target.linkedMRNumber,
              currentHeadOid: target.head,
              connectionId: getRepoRoutingConnectionId(target.repo),
              signal
            },
            now
          )
          const before = store.getGitHubCache()
          recordHostPROutcome(store, target.repo, target.branch, outcome, {
            linkedPRNumber: target.linkedMRNumber,
            currentHeadOid: target.head
          })
          const after = store.getGitHubCache()
          const afterEntry = after.pr[target.cacheKey]
          if (afterEntry && after !== before) {
            noteMainRecordedPREntry(store, target.cacheKey, afterEntry.fetchedAt)
          }
        })()
          .then(
            () => undefined,
            () => undefined
          )
          .finally(() => {
            state.inFlight.delete(target.attemptKey)
          })

        state.inFlight.set(target.attemptKey, read)
        await read
      }
    }

    const workerCount = Math.min(CODEBASE_BACKFILL_CONCURRENCY, targets.length)
    await Promise.all([...Array.from({ length: workerCount }, worker), ...pending])
  })()

  await waitBoundedBackfill(run, signal)
}
