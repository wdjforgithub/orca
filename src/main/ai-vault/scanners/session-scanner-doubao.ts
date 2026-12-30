import { basename, isAbsolute } from 'node:path'
import { DOUBAO_HISTORY_ID } from '#shared/doubao/doubao-data-dir'
import { createAccumulator, finalizeSession } from '../parsing/session-scanner-accumulator'
import { consumeCompleteJsonlLines } from '../parsing/session-scanner-jsonl-reader'
import { addSessionText } from '../parsing/session-scanner-messages'
import { normalizeTitleText } from '../parsing/session-scanner-text-normalization'
import type { FileWithMtime } from '../session-scanner-types'
import type { TranscriptMessageSink } from '../transcripts/session-transcript-consumers'
import type { SkippedTranscriptRecord } from '../transcripts/session-transcript-record-budget'

export async function parseDoubaoSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform,
  messages?: TranscriptMessageSink,
  signal?: AbortSignal,
  onSkippedRecords?: (rows: SkippedTranscriptRecord[]) => void
) {
  const sessionId = basename(file.path, '.jsonl')
  if (!DOUBAO_HISTORY_ID.test(sessionId)) {
    return null
  }
  const acc = createAccumulator({ agent: 'doubao', file, sessionId, messages })
  const { skippedRecords } = await consumeCompleteJsonlLines({
    path: file.path,
    start: 0,
    signal,
    drain: messages?.drain,
    onLine(line) {
      let row
      try {
        row = JSON.parse(line)
      } catch {
        return
      }
      if (!acc.cwd) {
        if (row?.type === 'session' && typeof row.cwd === 'string' && isAbsolute(row.cwd)) {
          acc.cwd = row.cwd
        }
        return
      }
      for (const [role, text] of [
        ['user', row?.query],
        ['assistant', row?.response]
      ] as const) {
        if (typeof text === 'string' && text.trim()) {
          if (role === 'user') {
            acc.fallbackTitle ??= normalizeTitleText(text)
          }
          addSessionText(acc, { role, text })
          acc.messageCount++
        }
      }
    }
  })
  if (skippedRecords.length) {
    onSkippedRecords?.(skippedRecords)
  }
  return acc.cwd && acc.messageCount ? finalizeSession(acc, platform) : null
}
