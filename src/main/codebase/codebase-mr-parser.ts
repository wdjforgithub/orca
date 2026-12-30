import {
  buildCodebaseMRUrl,
  parseCodebaseMRUrl,
  type CodebaseMRInfo,
  type CodebaseMRState,
  type CodebaseRepoRef
} from '../../shared/codebase/codebase-remote'
import { BytedCliError } from './bytedcli-exec'

const GIT_OID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

type JsonRecord = Record<string, unknown>

export function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

export function readString(record: JsonRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed.length > 0) {
        return trimmed
      }
    }
  }
  return ''
}

export function readPositiveInt(record: JsonRecord, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
      return value
    }
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
      const parsed = Number(value.trim())
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return parsed
      }
    }
  }
  return null
}

function readBoolean(record: JsonRecord, keys: readonly string[]): boolean | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'boolean') {
      return value
    }
  }
  return undefined
}

function normalizeGitOid(value: string): string | undefined {
  const trimmed = value.trim().toLowerCase()
  return GIT_OID_PATTERN.test(trimmed) ? trimmed : undefined
}

function normalizeMRState(rawStatus: string, draft: boolean): CodebaseMRState | null {
  switch (rawStatus.trim().toLowerCase()) {
    case 'open':
    case 'opened':
    case 'active':
    case 'locked':
      return draft ? 'draft' : 'open'
    case 'merged':
      return 'merged'
    case 'closed':
    case 'abandoned':
      return 'closed'
    default:
      return null
  }
}

function extractVersionCommits(
  mrRecord: JsonRecord,
  topVersion: JsonRecord | null
): { headSha?: string; versionCommitShas?: string[] } {
  const seen = new Set<string>()
  const versions = Array.isArray(mrRecord.Versions ?? mrRecord.versions)
    ? ((mrRecord.Versions ?? mrRecord.versions) as unknown[])
    : []

  let latestFromVersions: string | undefined
  let latestVersionNumber = -1
  for (const rawVersion of versions) {
    const versionRec = asRecord(rawVersion)
    if (!versionRec) {
      continue
    }
    const sha = normalizeGitOid(
      readString(versionRec, ['SourceCommitId', 'source_commit_id', 'head_sha', 'HeadSha'])
    )
    if (!sha) {
      continue
    }
    seen.add(sha)
    const versionNumber = readPositiveInt(versionRec, ['Number', 'number']) ?? 0
    if (versionNumber >= latestVersionNumber) {
      latestVersionNumber = versionNumber
      latestFromVersions = sha
    }
  }

  const topSha = topVersion
    ? normalizeGitOid(
        readString(topVersion, ['SourceCommitId', 'source_commit_id', 'head_sha', 'HeadSha'])
      )
    : undefined
  if (topSha) {
    seen.add(topSha)
  }

  const directHeadSha = normalizeGitOid(
    readString(mrRecord, ['HeadSha', 'head_sha', 'SourceCommitId', 'source_commit_id'])
  )
  if (directHeadSha) {
    seen.add(directHeadSha)
  }

  const headSha = topSha ?? latestFromVersions ?? directHeadSha
  const versionCommitShas = seen.size > 0 ? [...seen] : undefined
  return {
    ...(headSha ? { headSha } : {}),
    ...(versionCommitShas ? { versionCommitShas } : {})
  }
}

export function unwrapEnvelope(raw: unknown): JsonRecord {
  const root = asRecord(raw)
  if (!root) {
    throw new BytedCliError('invalid_json', 'Unexpected Codebase CLI response shape')
  }
  const status = typeof root.status === 'string' ? root.status.trim().toLowerCase() : ''
  if (status === 'error') {
    const errRec = asRecord(root.error)
    const code = errRec ? readString(errRec, ['code']) : ''
    const message = errRec ? readString(errRec, ['message']) : 'Codebase CLI returned an error'
    if (code === 'CODEBASE_NOT_FOUND' || /not found/i.test(message)) {
      throw new BytedCliError('not_found', message)
    }
    if (/unauth|login|token|forbidden|permission/i.test(`${code} ${message}`)) {
      throw new BytedCliError('auth_required', message)
    }
    throw new BytedCliError('command_failed', message)
  }
  const data = asRecord(root.data)
  if (status === 'success' && data) {
    return data
  }
  // Defensive fallback if CLI ever emits un-enveloped payloads.
  if (data) {
    return data
  }
  if ('merge_requests' in root || 'merge_request' in root) {
    return root
  }
  throw new BytedCliError('invalid_json', 'Missing data payload in Codebase CLI response')
}

export function parseCodebaseMRRecord(
  rawMR: unknown,
  repo: CodebaseRepoRef,
  topVersion: unknown = null
): CodebaseMRInfo | null {
  const mr = asRecord(rawMR)
  if (!mr) {
    return null
  }
  const number = readPositiveInt(mr, ['Number', 'number', 'iid', 'Iid'])
  if (number === null) {
    return null
  }
  const draft = readBoolean(mr, ['Draft', 'draft', 'WorkInProgress', 'work_in_progress']) ?? false
  const state = normalizeMRState(readString(mr, ['Status', 'status', 'State', 'state']), draft)
  if (!state) {
    return null
  }
  const title = readString(mr, ['Title', 'title']) || `MR !${number}`
  const sourceBranch = readString(mr, [
    'SourceBranchName',
    'source_branch_name',
    'source_branch',
    'SourceBranch'
  ])
  const targetBranch = readString(mr, [
    'TargetBranchName',
    'target_branch_name',
    'target_branch',
    'TargetBranch'
  ])
  const rawUrl = readString(mr, ['URL', 'url', 'WebUrl', 'web_url'])
  const parsed = parseCodebaseMRUrl(rawUrl)
  const url =
    parsed?.number === number && parsed.repo.path === repo.path
      ? rawUrl
      : buildCodebaseMRUrl(repo, number)
  const updatedAt = readString(mr, [
    'UpdatedAt',
    'updated_at',
    'MergedAt',
    'merged_at',
    'ClosedAt',
    'closed_at',
    'CreatedAt',
    'created_at'
  ])
  const mergedAt = readString(mr, ['MergedAt', 'merged_at']) || undefined
  const closedAt = readString(mr, ['ClosedAt', 'closed_at']) || undefined
  const mergeCommitSha = normalizeGitOid(
    readString(mr, ['MergeCommitId', 'merge_commit_id', 'merge_commit_sha'])
  )
  const autoMerge = readBoolean(mr, ['AutoMerge', 'auto_merge'])
  const { headSha, versionCommitShas } = extractVersionCommits(mr, asRecord(topVersion))

  return {
    repo,
    number,
    title,
    state,
    url,
    sourceBranch,
    targetBranch,
    updatedAt,
    ...(mergedAt ? { mergedAt } : {}),
    ...(closedAt ? { closedAt } : {}),
    ...(headSha ? { headSha } : {}),
    ...(mergeCommitSha ? { mergeCommitSha } : {}),
    ...(versionCommitShas ? { versionCommitShas } : {}),
    ...(autoMerge !== undefined ? { autoMerge } : {}),
    ...(draft ? { draft: true } : {})
  }
}

export function parseCodebaseMRListResponse(raw: unknown, repo: CodebaseRepoRef): CodebaseMRInfo[] {
  const data = unwrapEnvelope(raw)
  const list = data.merge_requests
  if (!Array.isArray(list)) {
    throw new BytedCliError(
      'invalid_json',
      'Expected merge_requests array in Codebase CLI response'
    )
  }
  const parsed: CodebaseMRInfo[] = []
  for (const item of list) {
    const mr = parseCodebaseMRRecord(item, repo)
    if (mr) {
      parsed.push(mr)
    }
  }
  return parsed
}

export function parseCodebaseMRGetResponse(
  raw: unknown,
  repo: CodebaseRepoRef
): CodebaseMRInfo | null {
  const data = unwrapEnvelope(raw)
  if (!('merge_request' in data) || data.merge_request == null) {
    return null
  }
  return parseCodebaseMRRecord(data.merge_request, repo, data.version ?? null)
}
