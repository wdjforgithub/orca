import type { CodebaseMRInfo, CodebaseRepoRef } from '../../shared/codebase/codebase-remote'
import type { HostedReviewLocalGitOptions } from '../source-control/hosted-review-git-options'
import { mergedReviewHeadIsEquivalent } from '../source-control/merged-review-head-equivalence'
import { shouldHideNonOpenReviewOnDefaultBranch } from '../source-control/repo-default-branch'
import { BytedCliError, runBytedCliJson, type BytedCliExecOptions } from './bytedcli-exec'
import { parseCodebaseMRGetResponse, parseCodebaseMRListResponse } from './codebase-mr-parser'
import { getCodebaseRepoRef } from './codebase-repo-detection'

const GIT_OID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

export type CodebaseMRBranchLookupArgs = {
  repoPath: string
  repo?: CodebaseRepoRef | null
  branch: string
  linkedMRNumber?: number | null
  currentHeadOid?: string | null
  connectionId?: string | null
  localGitOptions?: HostedReviewLocalGitOptions
  signal?: AbortSignal
  timeoutMs?: number
}

export type CodebaseMRBranchLookupOutcome =
  | { kind: 'found'; mr: CodebaseMRInfo }
  | { kind: 'not-found' }
  | { kind: 'unavailable'; reason: BytedCliError['kind']; message: string }

function normalizeBranchName(branch: string): string {
  return branch.replace(/^refs\/heads\//, '').trim()
}

function normalizeHeadOid(headOid: string | null | undefined): string | null {
  const trimmed = headOid?.trim().toLowerCase() ?? ''
  return GIT_OID_PATTERN.test(trimmed) ? trimmed : null
}

function sortByUpdatedDesc(mrs: readonly CodebaseMRInfo[]): CodebaseMRInfo[] {
  return [...mrs].sort((a, b) => {
    const aTime = Date.parse(a.updatedAt)
    const bTime = Date.parse(b.updatedAt)
    if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
      return bTime - aTime
    }
    return b.number - a.number
  })
}

export async function getCodebaseMRByNumber(
  repo: CodebaseRepoRef,
  number: number,
  options: BytedCliExecOptions = {}
): Promise<CodebaseMRInfo | null> {
  try {
    const raw = await runBytedCliJson(
      ['codebase', 'mr', 'get', String(number), '-R', repo.path],
      options
    )
    return parseCodebaseMRGetResponse(raw, repo)
  } catch (error) {
    if (error instanceof BytedCliError && error.kind === 'not_found') {
      return null
    }
    throw error
  }
}

export async function listCodebaseMRsForBranch(
  repo: CodebaseRepoRef,
  branch: string,
  options: BytedCliExecOptions = {}
): Promise<CodebaseMRInfo[]> {
  const raw = await runBytedCliJson(
    [
      'codebase',
      'mr',
      'list',
      '-R',
      repo.path,
      '--state',
      'all',
      '--head',
      branch,
      '--sort-by',
      'UpdatedAt',
      '--sort-order',
      'desc',
      '--page-size',
      '20'
    ],
    options
  )
  return sortByUpdatedDesc(
    parseCodebaseMRListResponse(raw, repo).filter((mr) => mr.sourceBranch === branch)
  )
}

export async function listCodebaseMergedMRsForCommit(
  repo: CodebaseRepoRef,
  commitSha: string,
  options: BytedCliExecOptions = {}
): Promise<CodebaseMRInfo[]> {
  const raw = await runBytedCliJson(
    [
      'codebase',
      'mr',
      'list',
      '-R',
      repo.path,
      '--state',
      'merged',
      '--commit',
      commitSha,
      '--page-size',
      '10'
    ],
    options
  )
  return sortByUpdatedDesc(parseCodebaseMRListResponse(raw, repo))
}

async function verifyMergedMRContainsHead(args: {
  repoPath: string
  repo: CodebaseRepoRef
  mr: CodebaseMRInfo
  headOid: string
  connectionId?: string | null
  localGitOptions?: HostedReviewLocalGitOptions
  execOptions: BytedCliExecOptions
}): Promise<boolean> {
  const { mr, headOid } = args
  if (mr.headSha?.toLowerCase() === headOid || mr.mergeCommitSha?.toLowerCase() === headOid) {
    return true
  }
  try {
    const commitMatches = await listCodebaseMergedMRsForCommit(args.repo, headOid, args.execOptions)
    if (commitMatches.some((candidate) => candidate.number === mr.number)) {
      return true
    }
  } catch {
    // Fall through to local Git equivalence proof if commit filter fails.
  }
  if (mr.headSha && mr.targetBranch) {
    return mergedReviewHeadIsEquivalent({
      repoPath: args.repoPath,
      connectionId: args.connectionId ?? null,
      localGitOptions: args.localGitOptions ?? {},
      reviewHeadOid: mr.headSha,
      baseBranchName: mr.targetBranch,
      headOid
    })
  }
  return false
}

async function enrichMergedMRWithHeadProof(args: {
  repoPath: string
  repo: CodebaseRepoRef
  mr: CodebaseMRInfo
  headOid: string | null
  connectionId?: string | null
  localGitOptions?: HostedReviewLocalGitOptions
  execOptions: BytedCliExecOptions
}): Promise<CodebaseMRInfo> {
  let detail = args.mr
  if (!detail.headSha) {
    const fetched = await getCodebaseMRByNumber(args.repo, args.mr.number, args.execOptions).catch(
      () => null
    )
    if (fetched) {
      detail = fetched
    }
  }
  if (!args.headOid || detail.state !== 'merged') {
    return detail
  }
  const contained = await verifyMergedMRContainsHead({
    repoPath: args.repoPath,
    repo: args.repo,
    mr: detail,
    headOid: args.headOid,
    connectionId: args.connectionId,
    localGitOptions: args.localGitOptions,
    execOptions: args.execOptions
  })
  return contained ? { ...detail, confirmedContainedHeadOid: args.headOid } : detail
}

export async function lookupCodebaseMRForBranch(
  args: CodebaseMRBranchLookupArgs
): Promise<CodebaseMRBranchLookupOutcome> {
  const repo =
    args.repo ?? (await getCodebaseRepoRef(args.repoPath, args.connectionId, args.localGitOptions))
  if (!repo) {
    return { kind: 'not-found' }
  }
  const branch = normalizeBranchName(args.branch)
  const headOid = normalizeHeadOid(args.currentHeadOid)
  const execOptions: BytedCliExecOptions = {
    cwd: args.repoPath,
    ...(args.signal ? { signal: args.signal } : {}),
    ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {})
  }

  try {
    const enrichMerged = (mr: CodebaseMRInfo) =>
      enrichMergedMRWithHeadProof({
        repoPath: args.repoPath,
        repo,
        mr,
        headOid,
        connectionId: args.connectionId,
        localGitOptions: args.localGitOptions,
        execOptions
      })

    if (
      typeof args.linkedMRNumber === 'number' &&
      Number.isSafeInteger(args.linkedMRNumber) &&
      args.linkedMRNumber > 0
    ) {
      const linked = await getCodebaseMRByNumber(repo, args.linkedMRNumber, execOptions)
      if (!linked) {
        return { kind: 'not-found' }
      }
      return {
        kind: 'found',
        mr: linked.state === 'merged' ? await enrichMerged(linked) : linked
      }
    }
    if (!branch) {
      return { kind: 'not-found' }
    }

    const candidates = await listCodebaseMRsForBranch(repo, branch, execOptions)
    if (candidates.length === 0) {
      return { kind: 'not-found' }
    }
    const active = candidates.find((mr) => mr.state === 'open' || mr.state === 'draft')
    if (active) {
      const detail = await getCodebaseMRByNumber(repo, active.number, execOptions).catch(
        () => active
      )
      return { kind: 'found', mr: detail ?? active }
    }

    const hideNonOpen = await shouldHideNonOpenReviewOnDefaultBranch({
      state: candidates[0]!.state,
      reviewNumber: candidates[0]!.number,
      branchName: branch,
      repoPath: args.repoPath,
      connectionId: args.connectionId ?? null,
      localGitOptions: args.localGitOptions ?? {}
    }).catch(() => false)
    if (hideNonOpen) {
      return { kind: 'not-found' }
    }

    const mergedCandidates = candidates.filter((mr) => mr.state === 'merged')
    if (mergedCandidates.length > 0) {
      if (headOid) {
        const commitMatches = await listCodebaseMergedMRsForCommit(
          repo,
          headOid,
          execOptions
        ).catch(() => [])
        const matchedBranchMR = commitMatches.find(
          (candidate) =>
            candidate.state === 'merged' &&
            candidate.sourceBranch === branch &&
            mergedCandidates.some((m) => m.number === candidate.number)
        )
        if (matchedBranchMR) {
          const detail =
            (await getCodebaseMRByNumber(repo, matchedBranchMR.number, execOptions).catch(
              () => null
            )) ?? matchedBranchMR
          return { kind: 'found', mr: { ...detail, confirmedContainedHeadOid: headOid } }
        }
      }
      const latest = candidates[0]!
      if (latest.state === 'merged') {
        return { kind: 'found', mr: await enrichMerged(latest) }
      }
      if (headOid) {
        const enriched = await enrichMerged(mergedCandidates[0]!)
        if (enriched.confirmedContainedHeadOid === headOid) {
          return { kind: 'found', mr: enriched }
        }
      }
    }

    const closed = candidates.find((mr) => mr.state === 'closed')
    return closed ? { kind: 'found', mr: closed } : { kind: 'not-found' }
  } catch (error) {
    if (error instanceof BytedCliError) {
      return { kind: 'unavailable', reason: error.kind, message: error.message }
    }
    return {
      kind: 'unavailable',
      reason: 'command_failed',
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

export {
  getCodebaseHostedReviewForBranch,
  getCodebasePRSnapshotForBranch,
  mapCodebaseMRToHostedReview,
  mapCodebaseMRToPRInfo
} from './codebase-mr-mappers'
