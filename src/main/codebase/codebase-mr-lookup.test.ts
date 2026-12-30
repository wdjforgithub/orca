import { afterEach, describe, expect, it, vi } from 'vitest'
import { withCodebaseDetails } from './codebase-mr-details'
import { DEFAULT_BYTEDCLI_CONCURRENCY, setBytedCliExecTestHooks } from './bytedcli-exec'
import {
  getCodebaseHostedReviewForBranch,
  getCodebasePRSnapshotForBranch,
  lookupCodebaseMRForBranch
} from './codebase-mr-lookup'

const REPO = { host: 'code.byted.org' as const, path: 'ad/ads-infra-fe' }
const HEAD_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const HEAD_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const HEAD_LOCAL_NEW = 'cccccccccccccccccccccccccccccccccccccccc'

afterEach(() => {
  setBytedCliExecTestHooks({
    runner: null,
    maxConcurrency: DEFAULT_BYTEDCLI_CONCURRENCY,
    resetState: true
  })
  vi.restoreAllMocks()
})

describe('codebase MR branch lookup', () => {
  it('prefers open/draft MR over older merged or closed MRs on the same branch', async () => {
    const runner = vi.fn(async (_binary: string, args: readonly string[]) => {
      if (args.includes('list')) {
        return {
          stdout: JSON.stringify({
            status: 'success',
            data: {
              merge_requests: [
                {
                  Number: 12,
                  Status: 'merged',
                  SourceBranchName: 'feat/ui',
                  TargetBranchName: 'feat/platform_mvp',
                  Title: 'old merged',
                  UpdatedAt: '2026-12-10T12:00:00Z',
                  URL: ''
                },
                {
                  Number: 15,
                  Status: 'open',
                  Draft: false,
                  SourceBranchName: 'feat/ui',
                  TargetBranchName: 'feat/platform_mvp',
                  Title: 'active open MR',
                  UpdatedAt: '2026-12-10T11:00:00Z',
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
              Number: 15,
              Status: 'open',
              Draft: false,
              SourceBranchName: 'feat/ui',
              TargetBranchName: 'feat/platform_mvp',
              Title: 'active open MR',
              UpdatedAt: '2026-12-10T11:00:00Z',
              URL: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/15'
            },
            version: { Number: 1, SourceCommitId: HEAD_A }
          }
        }),
        stderr: ''
      }
    })
    setBytedCliExecTestHooks({ runner, resetState: true })

    const review = await getCodebaseHostedReviewForBranch({
      repoPath: '/nonexistent-repo-for-unit-test',
      repo: REPO,
      branch: 'refs/heads/feat/ui',
      currentHeadOid: HEAD_A
    })

    expect(review).toMatchObject({
      provider: 'codebase',
      number: 15,
      state: 'open',
      title: 'active open MR',
      url: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/15',
      headSha: HEAD_A,
      baseRefName: 'feat/platform_mvp'
    })
  })

  it('confirms merged MR head containment via --commit membership when local HEAD is an earlier commit in the MR', async () => {
    const runner = vi.fn(async (_binary: string, args: readonly string[]) => {
      if (args.includes('--commit')) {
        return {
          stdout: JSON.stringify({
            status: 'success',
            data: {
              merge_requests: [
                {
                  Number: 20,
                  Status: 'merged',
                  SourceBranchName: 'feat/mvp-part',
                  TargetBranchName: 'feat/platform_mvp',
                  Title: 'merged into non-master',
                  UpdatedAt: '2026-12-10T15:00:00Z',
                  URL: ''
                }
              ]
            }
          }),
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
                  Number: 20,
                  Status: 'merged',
                  SourceBranchName: 'feat/mvp-part',
                  TargetBranchName: 'feat/platform_mvp',
                  Title: 'merged into non-master',
                  UpdatedAt: '2026-12-10T15:00:00Z',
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
              Number: 20,
              Status: 'merged',
              SourceBranchName: 'feat/mvp-part',
              TargetBranchName: 'feat/platform_mvp',
              Title: 'merged into non-master',
              UpdatedAt: '2026-12-10T15:00:00Z',
              URL: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/20'
            },
            version: { Number: 2, SourceCommitId: HEAD_B }
          }
        }),
        stderr: ''
      }
    })
    setBytedCliExecTestHooks({ runner, resetState: true })

    const outcome = await lookupCodebaseMRForBranch({
      repoPath: '/nonexistent-repo-for-unit-test',
      repo: REPO,
      branch: 'feat/mvp-part',
      currentHeadOid: HEAD_A
    })

    expect(outcome).toEqual({
      kind: 'found',
      mr: expect.objectContaining({
        number: 20,
        state: 'merged',
        headSha: HEAD_B,
        confirmedContainedHeadOid: HEAD_A,
        targetBranch: 'feat/platform_mvp'
      })
    })
  })

  it('does NOT set confirmedContainedHeadOid when local HEAD has new unmerged commits after merge', async () => {
    const runner = vi.fn(async (_binary: string, args: readonly string[]) => {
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
                  Number: 21,
                  Status: 'merged',
                  SourceBranchName: 'feat/reused',
                  TargetBranchName: 'feat/platform_mvp',
                  Title: 'already merged',
                  UpdatedAt: '2026-12-10T15:00:00Z',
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
              Number: 21,
              Status: 'merged',
              SourceBranchName: 'feat/reused',
              TargetBranchName: 'feat/platform_mvp',
              Title: 'already merged',
              UpdatedAt: '2026-12-10T15:00:00Z',
              URL: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/21'
            },
            version: { Number: 1, SourceCommitId: HEAD_A }
          }
        }),
        stderr: ''
      }
    })
    setBytedCliExecTestHooks({ runner, resetState: true })

    const outcome = await lookupCodebaseMRForBranch({
      repoPath: '/nonexistent-repo-for-unit-test',
      repo: REPO,
      branch: 'feat/reused',
      currentHeadOid: HEAD_LOCAL_NEW
    })

    expect(outcome).toEqual({
      kind: 'found',
      mr: expect.objectContaining({
        number: 21,
        state: 'merged',
        headSha: HEAD_A
      })
    })
    if (outcome.kind === 'found') {
      expect(outcome.mr.confirmedContainedHeadOid).toBeUndefined()
    }
  })

  it('gracefully degrades to null for hosted review and upstream-error for cleanup snapshot when bytedcli is missing or unauthenticated', async () => {
    setBytedCliExecTestHooks({
      runner: async () => {
        throw Object.assign(new Error('spawn bytedcli ENOENT'), { code: 'ENOENT' })
      },
      resetState: true
    })

    const hosted = await getCodebaseHostedReviewForBranch({
      repoPath: '/nonexistent-repo-for-unit-test',
      repo: REPO,
      branch: 'feat/x'
    })
    expect(hosted).toBeNull()

    const snapshot = await getCodebasePRSnapshotForBranch(
      {
        repoPath: '/nonexistent-repo-for-unit-test',
        repo: REPO,
        branch: 'feat/x'
      },
      () => 12345
    )
    expect(snapshot).toMatchObject({
      kind: 'upstream-error',
      fetchedAt: 12345
    })
  })
})

it('keeps discussions but drops stale approvals and incomplete check verdicts', async () => {
  const review = {
    provider: 'codebase',
    number: 15,
    title: 'change',
    url: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/15',
    headSha: HEAD_A,
    state: 'open',
    status: 'neutral',
    updatedAt: '',
    mergeable: 'UNKNOWN'
  } as const
  const status = {
    merge_request: { number: 15, source_commit_id: HEAD_A },
    review: { status: 'approved', approved_by: ['alice'] },
    check_runs: {
      total_count: 1,
      items: [
        {
          Name: 'CI',
          Status: 'completed',
          Conclusion: 'success',
          DetailsURL: 'javascript:alert(1)'
        }
      ]
    }
  }
  const discussion = {
    merge_request: { Number: 15 },
    threads: [{ Comments: [{ CreatedBy: { Username: 'bob' }, Content: 'Update docs' }] }]
  }
  setBytedCliExecTestHooks({
    runner: async (_, args) => ({
      stdout: JSON.stringify({
        status: 'success',
        data: args.includes('status') ? status : discussion
      }),
      stderr: ''
    }),
    resetState: true
  })
  expect(await withCodebaseDetails(review)).toMatchObject({
    status: 'success',
    reviewDecision: 'APPROVED',
    codebaseDetails: { status: { approvedBy: ['alice'], checks: [{ name: 'CI', url: null }] } }
  })
  status.check_runs.total_count = 2
  expect((await withCodebaseDetails({ ...review })).status).toBe('neutral')
  const newer = await withCodebaseDetails({ ...review, headSha: HEAD_B })
  expect(newer.reviewDecision).toBeUndefined()
  expect(newer.codebaseDetails?.discussion?.comments).toMatchObject([
    { author: 'bob', text: 'Update docs' }
  ])
})
