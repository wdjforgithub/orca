import type { PRCheckDetail } from '../github/checks/check-types'

export const CODEBASE_HOSTS = ['code.byted.org', 'code-tx.byted.org'] as const

export type CodebaseHost = (typeof CODEBASE_HOSTS)[number]

export type CodebaseRepoRef = {
  host: CodebaseHost
  path: string
}

export type CodebaseMRState = 'open' | 'draft' | 'merged' | 'closed'

export type CodebaseReviewDetails = {
  status?: {
    reviewers: string[]
    approvedBy: string[]
    disapprovedBy: string[]
    approvalsRequired?: number
    failedGates: string[]
    checks: PRCheckDetail[]
    totalChecks: number
  }
  discussion?: {
    total: number
    comments: { author: string; text: string; createdAt: string; status: string }[]
  }
}

export type CodebaseMRInfo = {
  repo: CodebaseRepoRef
  number: number
  title: string
  state: CodebaseMRState
  url: string
  sourceBranch: string
  targetBranch: string
  updatedAt: string
  mergedAt?: string
  closedAt?: string
  headSha?: string
  mergeCommitSha?: string
  versionCommitShas?: string[]
  confirmedContainedHeadOid?: string
  autoMerge?: boolean
  draft?: boolean
}

const CODEBASE_HOST_SET: ReadonlySet<string> = new Set(CODEBASE_HOSTS)

export function normalizeCodebaseHost(host: string | null | undefined): CodebaseHost | null {
  const normalized = host?.trim().toLowerCase() ?? ''
  return CODEBASE_HOST_SET.has(normalized) ? (normalized as CodebaseHost) : null
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

function normalizeRepoPath(rawPath: string): string | null {
  let cleaned = rawPath.trim()
  // Strip query/hash fragments if any leaked in from a URL.
  cleaned = cleaned.split(/[?#]/, 1)[0] ?? ''
  cleaned = cleaned.replace(/^\/+/, '').replace(/\/+$/, '')
  if (cleaned.toLowerCase().endsWith('.git')) {
    cleaned = cleaned.slice(0, -4)
  }
  cleaned = cleaned.replace(/\/+$/, '')
  if (!cleaned) {
    return null
  }
  const segments = cleaned.split('/')
  if (segments.length < 2) {
    return null
  }
  for (const segment of segments) {
    if (
      !segment ||
      segment === '.' ||
      segment === '..' ||
      /[\s\\]/.test(segment) ||
      hasControlChar(segment)
    ) {
      return null
    }
  }
  return segments.join('/')
}

/**
 * Parses a ByteDance Codebase Git remote URL (SSH SCP, `ssh://`, `https://`, or `http://`)
 * into its canonical host and multi-level repository path.
 */
export function parseCodebaseRemoteUrl(
  remoteUrl: string | null | undefined
): CodebaseRepoRef | null {
  const trimmed = remoteUrl?.trim() ?? ''
  if (!trimmed || hasControlChar(trimmed)) {
    return null
  }

  // Scheme-based URLs: https://, http://, ssh://
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      return null
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && parsed.protocol !== 'ssh:') {
      return null
    }
    const host = normalizeCodebaseHost(parsed.hostname)
    if (!host) {
      return null
    }
    const path = normalizeRepoPath(parsed.pathname)
    return path ? { host, path } : null
  }

  // SCP-style SSH remote: git@code.byted.org:group/sub/repo.git
  const scpMatch = /^(?:[^@\s:/]+@)?([^:\s/]+):(.+)$/.exec(trimmed)
  if (!scpMatch) {
    return null
  }
  const host = normalizeCodebaseHost(scpMatch[1])
  if (!host) {
    return null
  }
  const path = normalizeRepoPath(scpMatch[2])
  return path ? { host, path } : null
}

export function buildCodebaseMRUrl(repo: CodebaseRepoRef, number: number): string {
  return `https://${repo.host}/${repo.path}/merge_requests/${number}`
}

export function parseCodebaseMRUrl(
  rawUrl: string | null | undefined
): { repo: CodebaseRepoRef; number: number } | null {
  const trimmed = rawUrl?.trim() ?? ''
  if (!trimmed) {
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null
  }
  const host = normalizeCodebaseHost(parsed.hostname)
  if (!host) {
    return null
  }
  const match = /^\/(.+?)\/(?:-\/)?merge_requests\/(\d+)(?:\/.*)?$/i.exec(
    parsed.pathname.replace(/\/+$/, '')
  )
  if (!match) {
    return null
  }
  const repoPath = normalizeRepoPath(match[1])
  const number = Number(match[2])
  if (!repoPath || !Number.isSafeInteger(number) || number <= 0) {
    return null
  }
  return {
    repo: { host, path: repoPath },
    number
  }
}

export function isCodebaseUrl(rawUrl: string | null | undefined): boolean {
  const trimmed = rawUrl?.trim() ?? ''
  if (!trimmed) {
    return false
  }
  try {
    const parsed = new URL(trimmed)
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      normalizeCodebaseHost(parsed.hostname) !== null
    )
  } catch {
    return false
  }
}
