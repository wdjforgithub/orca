import type { CommitMessageModel } from '../../../source-control/ai/generation/commit-message-agent-spec'

export const TRAE_MODEL_LIST_ARGS = ['models', '--json']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Parse `traecli models --json`; the CLI's `name` is the model id its `--model` accepts. */
export function parseTraeModelList(stdout: string): CommitMessageModel[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) {
    return []
  }
  const seen = new Set<string>()
  const models: CommitMessageModel[] = []
  for (const row of parsed) {
    if (!isRecord(row) || typeof row.name !== 'string') {
      continue
    }
    const id = row.name.trim()
    if (!id || seen.has(id)) {
      continue
    }
    seen.add(id)
    models.push({
      id,
      label: id,
      ...(typeof row.description === 'string' && row.description.trim()
        ? { description: row.description.trim() }
        : {}),
      ...(typeof row.context_window === 'number'
        ? { contextWindowTokens: row.context_window }
        : {}),
      ...(typeof row.config_name === 'string' && row.config_name.trim()
        ? { resolvedModel: row.config_name.trim() }
        : {})
    })
  }
  return models
}
