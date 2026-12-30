import { createCleanupRepoReads } from '../workspaces/cleanup/scan/workspace-cleanup-companion-evidence'
import { createWorkspaceCleanupListing } from '../workspaces/cleanup/scan/workspace-cleanup-worktree-listing'
import { partialRuntimeStore } from '../runtime/construction/test-context/runtime-store-partial-fixture'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PersistedState } from '../../shared/orca-profiles/persisted-state-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { Worktree } from '../../shared/worktree/types'
import { composeWorktreeId } from '../../shared/worktree/id'
import { getWorkspaceCleanupMergeReasons } from '../../shared/workspace-cleanup/workspace-cleanup'
import { evaluateWorkspaceCleanup } from '../../shared/workspace-cleanup/workspace-cleanup-evaluation'
import { getDefaultWorkspaceCleanupRules } from '../../shared/workspace-cleanup/workspace-cleanup-policy'
import { WorkspaceCleanupEvidenceRowSchema } from '../workspaces/cleanup/scan/workspace-cleanup-evidence-entry'
import {
  createWorkspaceCleanupRepoRefs,
  readWorkspaceCleanupMergeEvidence
} from '../workspaces/cleanup/scan/workspace-cleanup-merge-evidence'
import { backfillWorkspaceCleanupPRCache } from '../workspaces/cleanup/scan/workspace-cleanup-pr-backfill'
import { readWorkspaceCleanupGitEvidence } from '../workspaces/cleanup/scan/workspace-cleanup-git-evidence'
import { buildWorkspaceCleanupCandidate } from '../workspaces/cleanup/scan/workspace-cleanup-candidate'
import { DEFAULT_BYTEDCLI_CONCURRENCY, setBytedCliExecTestHooks } from './bytedcli-exec'
import { getForgeProviderForRepository } from '../source-control/forge-provider-detection'

function cleanupReads(repo: Repo, cache: Parameters<typeof createCleanupRepoReads>[2]) {
  const store = partialRuntimeStore({
    getProjects: () => [],
    getRepos: () => [repo],
    getRepoForHost: (id) => (id === repo.id ? repo : undefined),
    getSettings: () => ({})
  })
  return createCleanupRepoReads(store, createWorkspaceCleanupListing(store), cache)
}

const tempDirs: string[] = []
const NOW = 10_000_000_000

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  }).trim()
}

function createCodebaseGitFixture(remoteUrl = 'git@code.byted.org:ad/ads-infra-fe.git'): {
  repo: Repo
  worktree: Worktree
  repoPath: string
  worktreePath: string
  headOid: string
} {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orca-codebase-cleanup-')))
  tempDirs.push(root)
  const repoPath = join(root, 'repo')
  const checkoutPath = join(root, 'wt-feat')

  execFileSync('git', ['init', '-b', 'master', repoPath], { encoding: 'utf8' })
  git(repoPath, ['remote', 'add', 'origin', remoteUrl])
  writeFileSync(join(repoPath, 'README.md'), 'init\n')
  git(repoPath, ['add', 'README.md'])
  git(repoPath, ['commit', '-m', 'init'])
  const masterOid = git(repoPath, ['rev-parse', 'HEAD'])
  git(repoPath, ['update-ref', 'refs/remotes/origin/master', masterOid])
  git(repoPath, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/master'])

  // Create a non-master integration trunk `origin/feat/platform_mvp` ahead of master.
  git(repoPath, ['checkout', '-b', 'feat/platform_mvp'])
  writeFileSync(join(repoPath, 'mvp.txt'), 'platform mvp base\n')
  git(repoPath, ['add', 'mvp.txt'])
  git(repoPath, ['commit', '-m', 'mvp base'])
  const mvpOid = git(repoPath, ['rev-parse', 'HEAD'])
  git(repoPath, ['update-ref', 'refs/remotes/origin/feat/platform_mvp', mvpOid])
  git(repoPath, ['checkout', 'master'])

  // Feature worktree branched from feat/platform_mvp.
  git(repoPath, ['worktree', 'add', '-b', 'feat/item133-mr', checkoutPath, 'feat/platform_mvp'])
  const worktreePath = git(checkoutPath, ['rev-parse', '--show-toplevel'])
  writeFileSync(join(worktreePath, 'feature.txt'), 'feature change\n')
  git(worktreePath, ['add', 'feature.txt'])
  git(worktreePath, ['commit', '-m', 'feat: codebase change'])
  const headOid = git(worktreePath, ['rev-parse', 'HEAD'])

  const repo: Repo = {
    id: 'repo-codebase',
    path: repoPath,
    displayName: 'ads-infra-fe',
    badgeColor: '#000',
    addedAt: 0
  }
  const worktree: Worktree = {
    id: composeWorktreeId(repo.id, worktreePath),
    repoId: repo.id,
    path: worktreePath,
    head: headOid,
    branch: 'refs/heads/feat/item133-mr',
    isBare: false,
    isMainWorktree: false,
    displayName: 'feat/item133-mr',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0
  }

  return { repo, worktree, repoPath, worktreePath, headOid }
}

function makeMemoryStore(repo: Repo) {
  let cache: PersistedState['githubCache'] = { pr: {}, issue: {} }
  return {
    getRepos: () => [repo],
    getGitHubCache: () => cache,
    setGitHubCache: (next: PersistedState['githubCache']) => {
      cache = next
    }
  }
}

afterEach(() => {
  setBytedCliExecTestHooks({
    runner: null,
    maxConcurrency: DEFAULT_BYTEDCLI_CONCURRENCY,
    resetState: true
  })
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('codebase workspace cleanup integration', () => {
  it('marks a squash-merged MR into non-master target branch (feat/platform_mvp) as merged with containsHead=true', async () => {
    const { repo, worktree, headOid } = createCodebaseGitFixture()
    const store = makeMemoryStore(repo)

    setBytedCliExecTestHooks({
      runner: async (_binary, args) => {
        if (args.includes('list') && args.includes('--commit')) {
          return {
            stdout: JSON.stringify({ status: 'success', data: { merge_requests: [] } }),
            stderr: ''
          }
        }
        if (args.includes('list')) {
          return {
            stdout: JSON.stringify({
              status: 'success',
              data: {
                merge_requests: [
                  {
                    Number: 13557,
                    Status: 'merged',
                    SourceBranchName: 'feat/item133-mr',
                    TargetBranchName: 'feat/platform_mvp',
                    Title: 'feat: merged into platform_mvp',
                    UpdatedAt: '2026-12-10T16:00:00Z',
                    URL: ''
                  }
                ]
              }
            }),
            stderr: ''
          }
        }
        return {
          stdout: JSON.stringify({
            status: 'success',
            data: {
              merge_request: {
                Number: 13557,
                Status: 'merged',
                SourceBranchName: 'feat/item133-mr',
                TargetBranchName: 'feat/platform_mvp',
                Title: 'feat: merged into platform_mvp',
                UpdatedAt: '2026-12-10T16:00:00Z',
                URL: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/13557'
              },
              version: { Number: 1, SourceCommitId: headOid }
            }
          }),
          stderr: ''
        }
      },
      resetState: true
    })

    const context = { repoPath: repo.path, executionHostId: 'local' as const }
    const provider = await getForgeProviderForRepository(context)
    expect(provider?.id).toBe('codebase')
    expect(await provider?.getReviewByNumber({ ...context, number: 13557 })).toMatchObject({
      provider: 'codebase',
      number: 13557
    })

    await backfillWorkspaceCleanupPRCache({
      store,
      runtime: {
        parts: {
          commands: {
            hostPRCache: null,
            listHostPRCacheWorktrees: async () => ({ worktrees: [worktree], repos: [repo] })
          }
        },
        getRepoPRForBranch: vi.fn()
      }
    })

    const repoRefs = createWorkspaceCleanupRepoRefs(repo)
    const merge = await readWorkspaceCleanupMergeEvidence(
      worktree,
      repo,
      store.getGitHubCache().pr,
      repoRefs
    )
    expect(merge?.mergedReview).toEqual({
      number: 13557,
      provider: 'codebase',
      containsHead: true,
      headOid
    })
    expect(getWorkspaceCleanupMergeReasons(merge)).toEqual(['merged'])

    // Verify persisted evidence schema accepts Codebase mergedReview rows.
    const schemaCheck = WorkspaceCleanupEvidenceRowSchema.safeParse({
      id: worktree.id,
      servedAt: NOW,
      entry: {
        keys: { local: 'a', review: 'b', drift: 'c', remotes: 'd' },
        landed: true,
        readRemotes: false,
        local: {
          clean: true,
          upstreamAhead: null,
          upstreamBehind: null,
          checkedAt: NOW,
          dirtyFileCount: 0,
          atRiskLocalFiles: { count: 0, samplePaths: [], complete: true }
        },
        refs: { merge, unpushed: null }
      }
    })
    expect(schemaCheck.success).toBe(true)

    const candidate = await buildWorkspaceCleanupCandidate({
      repo,
      worktree,
      scannedAt: NOW,
      route: { kind: 'local', hostId: 'local' },
      prCache: store.getGitHubCache().pr,
      skipGit: false,
      forceGitCheck: true,
      findAutomationRun: () => undefined,
      lockedByGit: false,
      companions: [],
      repoReads: cleanupReads(repo, store.getGitHubCache().pr)
    })
    expect(candidate.reasons).toContain('merged')
    expect(candidate.blockers).not.toContain('unpushed-commits')
    expect(
      evaluateWorkspaceCleanup(
        candidate,
        {
          source: 'global',
          rules: { ...getDefaultWorkspaceCleanupRules(), merged: { enabled: true } },
          inactiveActionSupported: false
        },
        NOW
      )
    ).toEqual({ action: 'delete', reason: 'merged' })
  })

  it('protects workspace with open-pr blocker when Codebase MR is open', async () => {
    const { repo, worktree, headOid } = createCodebaseGitFixture()
    const store = makeMemoryStore(repo)

    setBytedCliExecTestHooks({
      runner: async (_binary, args) => {
        if (args.includes('list')) {
          return {
            stdout: JSON.stringify({
              status: 'success',
              data: {
                merge_requests: [
                  {
                    Number: 13558,
                    Status: 'open',
                    SourceBranchName: 'feat/item133-mr',
                    TargetBranchName: 'feat/platform_mvp',
                    Title: 'wip: still open',
                    UpdatedAt: '2026-12-10T16:00:00Z',
                    URL: ''
                  }
                ]
              }
            }),
            stderr: ''
          }
        }
        return {
          stdout: JSON.stringify({
            status: 'success',
            data: {
              merge_request: {
                Number: 13558,
                Status: 'open',
                SourceBranchName: 'feat/item133-mr',
                TargetBranchName: 'feat/platform_mvp',
                Title: 'wip: still open',
                UpdatedAt: '2026-12-10T16:00:00Z',
                URL: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/13558'
              },
              version: { Number: 1, SourceCommitId: headOid }
            }
          }),
          stderr: ''
        }
      },
      resetState: true
    })

    await backfillWorkspaceCleanupPRCache({
      store,
      runtime: {
        parts: {
          commands: {
            hostPRCache: null,
            listHostPRCacheWorktrees: async () => ({ worktrees: [worktree], repos: [repo] })
          }
        },
        getRepoPRForBranch: vi.fn()
      }
    })

    const candidate = await buildWorkspaceCleanupCandidate({
      repo,
      worktree,
      scannedAt: NOW,
      route: { kind: 'local', hostId: 'local' },
      prCache: store.getGitHubCache().pr,
      skipGit: false,
      forceGitCheck: true,
      findAutomationRun: () => undefined,
      lockedByGit: false,
      companions: [],
      repoReads: cleanupReads(repo, store.getGitHubCache().pr)
    })
    expect(candidate.blockers).toContain('open-pr')
    expect(candidate.reasons).not.toContain('merged')
  })

  it('refuses to classify as merged and keeps unpushed-commits blocker when new local commits exist after MR merge', async () => {
    const { repo, worktree, worktreePath, headOid: mergedHeadOid } = createCodebaseGitFixture()
    // Add an extra local commit after the MR merged.
    writeFileSync(join(worktreePath, 'extra-unmerged.txt'), 'new local work\n')
    git(worktreePath, ['add', 'extra-unmerged.txt'])
    git(worktreePath, ['commit', '-m', 'local work after merge'])
    const newHeadOid = git(worktreePath, ['rev-parse', 'HEAD'])
    const updatedWorktree: Worktree = { ...worktree, head: newHeadOid }
    const store = makeMemoryStore(repo)

    setBytedCliExecTestHooks({
      runner: async (_binary, args) => {
        if (args.includes('--commit')) {
          return {
            stdout: JSON.stringify({ status: 'success', data: { merge_requests: [] } }),
            stderr: ''
          }
        }
        if (args.includes('list')) {
          return {
            stdout: JSON.stringify({
              status: 'success',
              data: {
                merge_requests: [
                  {
                    Number: 13557,
                    Status: 'merged',
                    SourceBranchName: 'feat/item133-mr',
                    TargetBranchName: 'feat/platform_mvp',
                    Title: 'feat: merged earlier',
                    UpdatedAt: '2026-12-10T16:00:00Z',
                    URL: ''
                  }
                ]
              }
            }),
            stderr: ''
          }
        }
        return {
          stdout: JSON.stringify({
            status: 'success',
            data: {
              merge_request: {
                Number: 13557,
                Status: 'merged',
                SourceBranchName: 'feat/item133-mr',
                TargetBranchName: 'feat/platform_mvp',
                Title: 'feat: merged earlier',
                UpdatedAt: '2026-12-10T16:00:00Z',
                URL: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/13557'
              },
              version: { Number: 1, SourceCommitId: mergedHeadOid }
            }
          }),
          stderr: ''
        }
      },
      resetState: true
    })

    await backfillWorkspaceCleanupPRCache({
      store,
      runtime: {
        parts: {
          commands: {
            hostPRCache: null,
            listHostPRCacheWorktrees: async () => ({ worktrees: [updatedWorktree], repos: [repo] })
          }
        },
        getRepoPRForBranch: vi.fn()
      }
    })

    const repoRefs = createWorkspaceCleanupRepoRefs(repo)
    const gitEvidence = await readWorkspaceCleanupGitEvidence(
      updatedWorktree,
      repo,
      { kind: 'local', hostId: 'local' },
      store.getGitHubCache().pr,
      repoRefs
    )
    expect(gitEvidence.merge?.mergedReview).toEqual({
      number: 13557,
      provider: 'codebase',
      containsHead: false
    })
    expect(getWorkspaceCleanupMergeReasons(gitEvidence.merge)).toEqual([])
    expect(gitEvidence.blockers).toContain('unpushed-commits')
  })

  it('proves containsHead after local rebase onto non-master target branch (feat/platform_mvp)', async () => {
    const {
      repo,
      worktree,
      repoPath,
      worktreePath,
      headOid: mergedHeadOid
    } = createCodebaseGitFixture()

    // Advance origin/feat/platform_mvp with another unrelated commit and rebase the feature worktree onto it.
    git(repoPath, ['checkout', 'feat/platform_mvp'])
    writeFileSync(join(repoPath, 'other.txt'), 'upstream mvp change\n')
    git(repoPath, ['add', 'other.txt'])
    git(repoPath, ['commit', '-m', 'upstream mvp commit'])
    const advancedMvpOid = git(repoPath, ['rev-parse', 'HEAD'])
    git(repoPath, ['update-ref', 'refs/remotes/origin/feat/platform_mvp', advancedMvpOid])
    git(repoPath, ['checkout', 'master'])

    git(worktreePath, ['rebase', 'refs/remotes/origin/feat/platform_mvp'])
    const rebasedHeadOid = git(worktreePath, ['rev-parse', 'HEAD'])
    expect(rebasedHeadOid).not.toBe(mergedHeadOid)

    const rebasedWorktree: Worktree = { ...worktree, head: rebasedHeadOid }
    const store = makeMemoryStore(repo)

    setBytedCliExecTestHooks({
      runner: async (_binary, args) => {
        if (args.includes('--commit')) {
          return {
            stdout: JSON.stringify({ status: 'success', data: { merge_requests: [] } }),
            stderr: ''
          }
        }
        if (args.includes('list')) {
          return {
            stdout: JSON.stringify({
              status: 'success',
              data: {
                merge_requests: [
                  {
                    Number: 13559,
                    Status: 'merged',
                    SourceBranchName: 'feat/item133-mr',
                    TargetBranchName: 'feat/platform_mvp',
                    Title: 'feat: merged before local rebase',
                    UpdatedAt: '2026-12-10T16:00:00Z',
                    URL: ''
                  }
                ]
              }
            }),
            stderr: ''
          }
        }
        return {
          stdout: JSON.stringify({
            status: 'success',
            data: {
              merge_request: {
                Number: 13559,
                Status: 'merged',
                SourceBranchName: 'feat/item133-mr',
                TargetBranchName: 'feat/platform_mvp',
                Title: 'feat: merged before local rebase',
                UpdatedAt: '2026-12-10T16:00:00Z',
                URL: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/13559'
              },
              version: { Number: 1, SourceCommitId: mergedHeadOid }
            }
          }),
          stderr: ''
        }
      },
      resetState: true
    })

    await backfillWorkspaceCleanupPRCache({
      store,
      runtime: {
        parts: {
          commands: {
            hostPRCache: null,
            listHostPRCacheWorktrees: async () => ({ worktrees: [rebasedWorktree], repos: [repo] })
          }
        },
        getRepoPRForBranch: vi.fn()
      }
    })

    const repoRefs = createWorkspaceCleanupRepoRefs(repo)
    const merge = await readWorkspaceCleanupMergeEvidence(
      rebasedWorktree,
      repo,
      store.getGitHubCache().pr,
      repoRefs
    )
    expect(merge?.mergedReview).toEqual({
      number: 13559,
      provider: 'codebase',
      containsHead: true,
      headOid: rebasedHeadOid
    })
    expect(getWorkspaceCleanupMergeReasons(merge)).toEqual(['merged'])
  })

  it('creates a Codebase draft and resolves an uncertain submission without repeating a write', async () => {
    const { repo } = createCodebaseGitFixture()
    const provider = await getForgeProviderForRepository({
      repoPath: repo.path,
      executionHostId: 'local'
    })
    const input = {
      provider: 'codebase' as const,
      base: 'origin/master',
      head: 'feat/item133-mr',
      title: 'Work',
      body: 'two\nlines',
      draft: true
    }
    const mr = {
      Number: 173,
      SourceBranchName: input.head,
      TargetBranchName: 'master',
      Status: 'open',
      Draft: true
    }
    let writes = 0
    setBytedCliExecTestHooks({
      runner: async (_command, args, options) => {
        if (args.includes('list')) {
          return { stdout: JSON.stringify({ data: { merge_requests: [mr] } }), stderr: '' }
        }
        writes += 1
        if (writes > 1) {
          throw new Error('timed out')
        }
        if (
          !args.includes('--draft') ||
          args.includes('--push') ||
          options.input !== input.body ||
          args[args.indexOf('--body-file') + 1] !== '-' ||
          args[args.indexOf('--base') + 1] !== 'master' ||
          args[args.indexOf('--remove-source-branch') + 1] !== 'false'
        ) {
          throw new Error('unexpected submission')
        }
        return {
          stdout: JSON.stringify({ status: 'success', data: { MergeRequest: mr } }),
          stderr: ''
        }
      }
    })
    const url = 'https://code.byted.org/ad/ads-infra-fe/merge_requests/173'
    const create = () => provider?.createReview?.(repo.path, input, 'local')
    expect(await create()).toEqual({ ok: true, number: 173, url })
    expect(await create()).toMatchObject({
      ok: false,
      code: 'already_exists',
      existingReview: { number: 173, url }
    })
    expect(writes).toBe(2)
  })

  it('never invokes bytedcli for non-Codebase (GitHub) repositories', async () => {
    const { repo, worktree } = createCodebaseGitFixture('https://github.com/stablyai/orca.git')
    const store = makeMemoryStore(repo)
    const runner = vi.fn()
    setBytedCliExecTestHooks({ runner, resetState: true })

    await backfillWorkspaceCleanupPRCache({
      store,
      runtime: {
        parts: {
          commands: {
            hostPRCache: null,
            listHostPRCacheWorktrees: async () => ({ worktrees: [worktree], repos: [repo] })
          }
        },
        getRepoPRForBranch: vi.fn()
      }
    })

    expect(runner).not.toHaveBeenCalled()
  })
})
