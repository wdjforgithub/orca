import { describe, expect, it } from 'vitest'
import {
  buildCodebaseMRUrl,
  isCodebaseUrl,
  parseCodebaseMRUrl,
  parseCodebaseRemoteUrl
} from './codebase-remote'

describe('codebase remote and URL parsing', () => {
  it('parses SCP-style SSH remotes including multi-level groups and code-tx host', () => {
    expect(parseCodebaseRemoteUrl('git@code.byted.org:ad/ads-infra-fe.git')).toEqual({
      host: 'code.byted.org',
      path: 'ad/ads-infra-fe'
    })
    expect(parseCodebaseRemoteUrl('git@code.byted.org:org/team/sub/service.git')).toEqual({
      host: 'code.byted.org',
      path: 'org/team/sub/service'
    })
    expect(parseCodebaseRemoteUrl('git@code-tx.byted.org:academy/bytedcli-plugin')).toEqual({
      host: 'code-tx.byted.org',
      path: 'academy/bytedcli-plugin'
    })
  })

  it('parses HTTPS, HTTP, and ssh:// remotes with optional .git suffix and ports', () => {
    expect(parseCodebaseRemoteUrl('https://code.byted.org/academy/bytedcli-plugin.git')).toEqual({
      host: 'code.byted.org',
      path: 'academy/bytedcli-plugin'
    })
    expect(parseCodebaseRemoteUrl('https://code.byted.org/a/b/c/repo/')).toEqual({
      host: 'code.byted.org',
      path: 'a/b/c/repo'
    })
    expect(parseCodebaseRemoteUrl('ssh://git@code.byted.org:22/ad/ranking_agent.git')).toEqual({
      host: 'code.byted.org',
      path: 'ad/ranking_agent'
    })
  })

  it('rejects non-Codebase hosts, malformed paths, and traversal attempts', () => {
    expect(parseCodebaseRemoteUrl('git@github.com:stablyai/orca.git')).toBeNull()
    expect(parseCodebaseRemoteUrl('https://gitlab.com/group/project.git')).toBeNull()
    expect(parseCodebaseRemoteUrl('https://evil-code.byted.org/a/b.git')).toBeNull()
    expect(parseCodebaseRemoteUrl('git@code.byted.org:single-segment.git')).toBeNull()
    expect(parseCodebaseRemoteUrl('git@code.byted.org:group/../secret.git')).toBeNull()
    expect(parseCodebaseRemoteUrl('file:///Users/me/code.byted.org/a/b')).toBeNull()
    expect(parseCodebaseRemoteUrl('')).toBeNull()
  })

  it('builds and parses canonical Codebase MR URLs', () => {
    const repo = { host: 'code.byted.org' as const, path: 'ad/ads-infra-fe' }
    const url = buildCodebaseMRUrl(repo, 13557)
    expect(url).toBe('https://code.byted.org/ad/ads-infra-fe/merge_requests/13557')
    expect(isCodebaseUrl(url)).toBe(true)
    expect(isCodebaseUrl('https://github.com/stablyai/orca/pull/1')).toBe(false)
    expect(parseCodebaseMRUrl(url)).toEqual({ repo, number: 13557 })
    expect(parseCodebaseMRUrl('https://code.byted.org/a/b/c/-/merge_requests/42/diffs')).toEqual({
      repo: { host: 'code.byted.org', path: 'a/b/c' },
      number: 42
    })
    expect(parseCodebaseMRUrl('https://code.byted.org/ad/ads-infra-fe/merge_requests/0')).toBeNull()
  })
})
