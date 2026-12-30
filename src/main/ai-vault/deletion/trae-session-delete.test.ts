import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { validateAiVaultSessionDeleteTarget } from './session-delete-target'

describe('Trae AI Vault session deletion target', () => {
  it('accepts a scanned rollout with its artifacts folder and rejects paths outside the session root', () => {
    const root = mkdtempSync(join(tmpdir(), 'trae-delete-'))
    const sessions = join(root, 'sessions')
    const rolloutDir = join(sessions, '2026', '12', '17')
    mkdirSync(rolloutDir, { recursive: true })
    const rollout = join(rolloutDir, 'rollout-2026-12-17T10-00-00-abc.jsonl')
    writeFileSync(rollout, '{}\n')
    const artifacts = `${rollout}.artifacts`
    mkdirSync(artifacts)
    const validation = validateAiVaultSessionDeleteTarget({
      agent: 'trae',
      filePath: rollout,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      rootOptions: { traeSessionsDir: sessions }
    })
    expect(validation).toMatchObject({
      allowed: true,
      agent: 'trae',
      resolvedPath: rollout,
      removals: [
        { path: artifacts, kind: 'directory' },
        { path: rollout, kind: 'file' }
      ]
    })
    const outside = validateAiVaultSessionDeleteTarget({
      agent: 'trae',
      filePath: join(root, 'rollout-outside.jsonl'),
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      rootOptions: { traeSessionsDir: sessions }
    })
    expect(outside).toMatchObject({ allowed: false, reason: 'path-outside-known-roots' })
  })
})
