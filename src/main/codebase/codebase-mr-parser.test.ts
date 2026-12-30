import { describe, expect, it } from 'vitest'
import { BytedCliError } from './bytedcli-exec'
import { parseCodebaseMRGetResponse, parseCodebaseMRListResponse } from './codebase-mr-parser'

const REPO = { host: 'code.byted.org' as const, path: 'ad/ads-infra-fe' }

describe('codebase MR JSON parser', () => {
  it('parses real bytedcli codebase mr list payloads and synthesizes missing URLs', () => {
    const payload = {
      status: 'success',
      data: {
        repository: { path: 'ad/ads-infra-fe', id: '468171' },
        total_count: 2,
        merge_requests: [
          {
            Number: 13557,
            Status: 'open',
            Draft: true,
            SourceBranchName: 'feat/item126-fe',
            TargetBranchName: 'feat/platform_mvp',
            Title: 'feat: polish auto_dev',
            UpdatedAt: '2026-12-10T16:01:05Z',
            URL: '',
            AutoMerge: false,
            MergeCommitId: ''
          },
          {
            Number: 13500,
            Status: 'merged',
            Draft: false,
            SourceBranchName: 'feat/old',
            TargetBranchName: 'master',
            Title: 'feat: landed',
            UpdatedAt: '2026-12-09T10:00:00Z',
            MergedAt: '2026-12-09T10:00:00Z',
            URL: '',
            MergeCommitId: '5848efb80a5eb0f7a973b93104ff1fc012125e21'
          }
        ]
      },
      error: null
    }

    const parsed = parseCodebaseMRListResponse(payload, REPO)
    expect(parsed).toEqual([
      {
        repo: REPO,
        number: 13557,
        title: 'feat: polish auto_dev',
        state: 'draft',
        url: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/13557',
        sourceBranch: 'feat/item126-fe',
        targetBranch: 'feat/platform_mvp',
        updatedAt: '2026-12-10T16:01:05Z',
        autoMerge: false,
        draft: true
      },
      {
        repo: REPO,
        number: 13500,
        title: 'feat: landed',
        state: 'merged',
        url: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/13500',
        sourceBranch: 'feat/old',
        targetBranch: 'master',
        updatedAt: '2026-12-09T10:00:00Z',
        mergedAt: '2026-12-09T10:00:00Z',
        mergeCommitSha: '5848efb80a5eb0f7a973b93104ff1fc012125e21'
      }
    ])
  })

  it('parses real bytedcli codebase mr get payloads with latest version SourceCommitId', () => {
    const payload = {
      status: 'success',
      data: {
        merge_request: {
          Number: 13557,
          Status: 'merged',
          Draft: false,
          SourceBranchName: 'feat/item126-fe',
          TargetBranchName: 'feat/platform_mvp',
          Title: 'feat: polish auto_dev',
          UpdatedAt: '2026-12-10T16:01:05Z',
          MergedAt: '2026-12-10T16:05:00Z',
          URL: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/13557',
          MergeCommitId: 'aed1e905559938fa7c4d9bea5c191845cc808c9f',
          Versions: [
            { Number: 1, SourceCommitId: 'd47e41ded1428b33028b2a3e6c470d6fe2fca8a8' },
            { Number: 2, SourceCommitId: 'c14f2e18e8b666df8a040950eb210a697e20d47e' }
          ]
        },
        version: {
          Number: 2,
          SourceCommitId: 'c14f2e18e8b666df8a040950eb210a697e20d47e'
        }
      },
      error: null
    }

    const mr = parseCodebaseMRGetResponse(payload, REPO)
    expect(mr).toMatchObject({
      number: 13557,
      state: 'merged',
      targetBranch: 'feat/platform_mvp',
      headSha: 'c14f2e18e8b666df8a040950eb210a697e20d47e',
      mergeCommitSha: 'aed1e905559938fa7c4d9bea5c191845cc808c9f',
      url: 'https://code.byted.org/ad/ads-infra-fe/merge_requests/13557'
    })
    expect(mr?.versionCommitShas).toEqual([
      'd47e41ded1428b33028b2a3e6c470d6fe2fca8a8',
      'c14f2e18e8b666df8a040950eb210a697e20d47e'
    ])
  })

  it('classifies Codebase CLI error envelopes cleanly', () => {
    expect(() =>
      parseCodebaseMRGetResponse(
        {
          status: 'error',
          data: null,
          error: { code: 'CODEBASE_NOT_FOUND', message: 'Merge request not found' }
        },
        REPO
      )
    ).toThrowError(BytedCliError)

    try {
      parseCodebaseMRListResponse(
        {
          status: 'error',
          data: null,
          error: { code: 'UNAUTHORIZED', message: 'Login required' }
        },
        REPO
      )
    } catch (error) {
      expect(error).toBeInstanceOf(BytedCliError)
      expect((error as BytedCliError).kind).toBe('auth_required')
    }
  })
})
