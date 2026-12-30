import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseDoubaoSessionFile } from './session-scanner-doubao'

it('indexes an explicitly imported snapshot and resumes using its original Doubao ID', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'orca-doubao-test-'))
  try {
    const path = join(cwd, 'example-42.jsonl')
    await writeFile(
      path,
      `${JSON.stringify({ type: 'session', cwd })}\n{"query":"question","response":"answer"}\n`
    )
    const file = { path, mtimeMs: 0, modifiedAt: new Date(0).toISOString() }
    expect(await parseDoubaoSessionFile(file, process.platform)).toMatchObject({
      sessionId: 'example-42',
      agent: 'doubao',
      cwd,
      messageCount: 2,
      title: 'question',
      resumeCommand: expect.stringContaining('--resume')
    })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
