import { parseCodebaseMRUrl, type CodebaseReviewDetails } from '#shared/codebase/codebase-remote'
import type { PRCheckDetail } from '#shared/github/checks/check-types'
import { summarizeProviderChecks } from '#shared/source-control/checks/provider-check-summary'
import type { HostedReviewInfo } from '#shared/source-control/hosted-review/hosted-review-contracts'
import { runBytedCliJson } from './bytedcli-exec'
import { asRecord, readString, unwrapEnvelope } from './codebase-mr-parser'

type RecordValue = Record<string, unknown>

function records(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.map(asRecord).filter((row) => row !== null) : []
}

function names(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((name): name is string => typeof name === 'string' && !!name)
    : []
}

function readCheck(row: RecordValue): PRCheckDetail {
  const name = readString(row, ['Name', 'name'])
  const status = readString(row, ['Status', 'status']).toLowerCase()
  const conclusion = readString(row, ['Conclusion', 'conclusion']).toLowerCase()
  const url = readString(row, ['DetailsURL', 'detailsUrl'])
  const result = conclusion === 'failed' || conclusion === 'error' ? 'failure' : conclusion
  return {
    name,
    url: /^https:\/\//i.test(url) ? url : null,
    status: status === 'completed' ? 'completed' : status === 'queued' ? 'queued' : 'in_progress',
    conclusion:
      result === 'success' ||
      result === 'failure' ||
      result === 'cancelled' ||
      result === 'timed_out' ||
      result === 'skipped' ||
      result === 'action_required'
        ? result
        : status === 'completed'
          ? 'neutral'
          : null
  }
}

function parseStatus(data: RecordValue, mr: HostedReviewInfo): HostedReviewInfo {
  const source = asRecord(data.merge_request)
  const head = source?.source_commit_id
  const review = asRecord(data.review)
  const runs = asRecord(data.check_runs)
  if (
    source?.number !== mr.number ||
    (head && mr.headSha && head !== mr.headSha) ||
    !review ||
    !runs ||
    !Array.isArray(runs.items)
  ) {
    return mr
  }
  const checks = records(runs.items).map(readCheck)
  const totalChecks = typeof runs.total_count === 'number' ? runs.total_count : checks.length
  const mergeability = asRecord(data.mergeability)
  const approvedBy = names(review.approved_by)
  const disapprovedBy = names(review.disapproved_by)
  const reviewStatus = readString(review, ['status']).toLowerCase()
  const summary = totalChecks === checks.length ? summarizeProviderChecks(checks) : undefined
  return {
    ...mr,
    reviewDecision:
      disapprovedBy.length || reviewStatus === 'disapproved'
        ? 'CHANGES_REQUESTED'
        : reviewStatus === 'approved'
          ? 'APPROVED'
          : reviewStatus
            ? 'REVIEW_REQUIRED'
            : null,
    mergeable: mergeability?.mergeable === true ? 'MERGEABLE' : 'UNKNOWN',
    checksSummary: summary,
    status: summary && summary.state !== 'none' ? summary.state : 'neutral',
    codebaseDetails: {
      status: {
        reviewers: names(review.reviewers),
        approvedBy,
        disapprovedBy,
        approvalsRequired:
          typeof review.approvals_required === 'number' ? review.approvals_required : undefined,
        failedGates: names(mergeability?.failed_checks),
        checks,
        totalChecks
      }
    }
  }
}

function parseDiscussion(
  data: RecordValue,
  mr: HostedReviewInfo
): CodebaseReviewDetails['discussion'] {
  const source = asRecord(data.merge_request)
  if ((source?.Number ?? source?.number) !== mr.number || !Array.isArray(data.threads)) {
    return undefined
  }
  const comment = (row: RecordValue, status: string) => ({
    text: readString(row, ['Content']).slice(0, 2048),
    author: readString(asRecord(row.CreatedBy ?? row.Author) ?? {}, ['Username', 'Name']),
    createdAt: readString(row, ['CreatedAt']),
    status
  })
  const comments = [
    ...records(data.threads).flatMap((thread) =>
      records(thread.Comments).map((row) => comment(row, readString(thread, ['Status'])))
    ),
    ...records(data.review_notes).map((row) => comment(row, readString(row, ['ReviewStatus'])))
  ]
    .filter((row) => row.text)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return { total: comments.length, comments: comments.slice(0, 20) }
}

async function loadDetails(mr: HostedReviewInfo): Promise<HostedReviewInfo> {
  const ref = parseCodebaseMRUrl(mr.url)
  if (ref?.number !== mr.number) {
    return mr
  }
  const read = (...command: string[]) =>
    runBytedCliJson(['codebase', 'mr', ...command, String(mr.number), '-R', ref.repo.path]).then(
      unwrapEnvelope
    )
  const [review, discussion] = await Promise.all([
    read('status', '--page-size', '100')
      .then((data) => parseStatus(data, mr))
      .catch(() => mr),
    read('comment', 'list')
      .then((data) => parseDiscussion(data, mr))
      .catch(() => undefined)
  ])
  return { ...review, codebaseDetails: { ...review.codebaseDetails, discussion } }
}

// Deduplicate until a fresh branch read replaces the review object.
const details = new WeakMap<HostedReviewInfo, Promise<HostedReviewInfo>>()
export function withCodebaseDetails(mr: HostedReviewInfo): Promise<HostedReviewInfo> {
  const current = details.get(mr)
  if (current) {
    return current
  }
  const read = loadDetails(mr)
  details.set(mr, read)
  return read
}
