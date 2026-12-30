import { expect, it } from 'vitest'
import { doubaoSnapshot } from './doubao-history'
import { DOUBAO_HISTORY_ID } from '#shared/doubao/doubao-data-dir'

it('imports only complete prompt and response pairs and omits account metadata', () => {
  const text = doubaoSnapshot(
    [{ query: 'one\ntwo', response: 'reply', token: 'secret' }],
    '/workspace'
  )
  expect(text.split('\n')).toEqual([
    '{"type":"session","cwd":"/workspace"}',
    '{"query":"one\\ntwo","response":"reply"}',
    ''
  ])
  expect(() => doubaoSnapshot([{ query: 'prompt' }], '/workspace')).toThrow()
  expect(() => doubaoSnapshot([], '/workspace')).toThrow()
  for (const id of ['../other', '--model', 'a/b', 'id\nline']) {
    expect(DOUBAO_HISTORY_ID.test(id)).toBe(false)
  }
})
