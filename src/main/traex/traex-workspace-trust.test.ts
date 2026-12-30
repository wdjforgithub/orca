import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse, stringify } from 'smol-toml'
import { expect, it } from 'vitest'
import { markTraexWorkspaceTrusted } from './traex-workspace-trust'

it('records only the real workspace path and preserves existing TRAE CLI decisions', () => {
  const root = mkdtempSync(join(tmpdir(), 'orca-traex-trust-'))
  try {
    const workspace = join(root, 'workspace')
    const workspaceLink = join(root, 'alias')
    const rejected = join(root, 'rejected')
    const config = join(root, 'traecli.toml')
    mkdirSync(workspace)
    mkdirSync(rejected)
    symlinkSync(workspace, workspaceLink, 'junction')
    const canonical = realpathSync.native(workspace)
    const rejectedPath = realpathSync.native(rejected)
    const original = stringify({
      model: 'keep-me',
      projects: { [rejectedPath]: { trust_level: 'untrusted' } }
    })
    writeFileSync(config, original)

    markTraexWorkspaceTrusted(rejected, config)
    expect(readFileSync(config, 'utf-8')).toBe(original)
    markTraexWorkspaceTrusted(workspaceLink, config)
    const updated = readFileSync(config, 'utf-8')
    expect(updated.startsWith(original)).toBe(true)
    expect(parse(updated)).toEqual({
      model: 'keep-me',
      projects: {
        [rejectedPath]: { trust_level: 'untrusted' },
        [canonical]: { trust_level: 'trusted' }
      }
    })
    markTraexWorkspaceTrusted(workspace, config)
    expect(readFileSync(config, 'utf-8')).toBe(updated)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
