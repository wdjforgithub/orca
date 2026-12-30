import { buildCodebaseMRUrl, type CodebaseRepoRef } from '#shared/codebase/codebase-remote'
import type {
  CreateHostedReviewInput,
  CreateHostedReviewResult
} from '#shared/source-control/hosted-review/hosted-review-contracts'
import {
  resolvePullRequestFields,
  UNCONFIRMED_PULL_REQUEST,
  withExistingPullRequest
} from '../source-control/rest-pull-request-creation'
import { BytedCliError, runBytedCliJson } from './bytedcli-exec'
import { asRecord, readPositiveInt, unwrapEnvelope } from './codebase-mr-parser'
import { listCodebaseMRsForBranch } from './codebase-mr-lookup'

export async function isCodebaseAuthenticated(): Promise<boolean> {
  try {
    const status = unwrapEnvelope(await runBytedCliJson(['auth', 'status']))
    const jwtState = asRecord(status.zti_jwt)?.state
    return status.authenticated === true || jwtState === 'ready' || jwtState === 'available'
  } catch {
    return false
  }
}

export async function createCodebaseMR(
  repo: CodebaseRepoRef | null,
  repoPath: string,
  connectionId: string | null,
  input: CreateHostedReviewInput
): Promise<CreateHostedReviewResult> {
  if (!repo) {
    return {
      ok: false,
      code: 'unsupported_provider',
      reason: 'repository_not_found',
      error: 'Codebase repository not found.'
    }
  }
  const fields = await resolvePullRequestFields(repoPath, input, connectionId)
  if (!fields.ok) {
    return fields
  }
  const { base, head, title, body } = fields
  const existing = async () =>
    (await listCodebaseMRsForBranch(repo, head)).find(
      (mr) => mr.targetBranch === base && (mr.state === 'open' || mr.state === 'draft')
    ) ?? null

  // Keep descriptions out of process listings. Never push branches or delete the source on merge.
  const args = [
    'codebase',
    'mr',
    'create',
    '-R',
    repo.path,
    '--head',
    head,
    '--base',
    base,
    '--title',
    title,
    '--remove-source-branch',
    'false',
    ...(input.draft ? ['--draft'] : []),
    ...(body ? ['--body-file', '-'] : [])
  ]
  try {
    const data = unwrapEnvelope(
      await runBytedCliJson(args, { input: body || undefined, timeoutMs: 60_000 })
    )
    const mr = asRecord(data.MergeRequest ?? data.merge_request)
    const number = mr && readPositiveInt(mr, ['Number', 'number'])
    if (number) {
      return { ok: true, number, url: buildCodebaseMRUrl(repo, number) }
    }
  } catch (error) {
    if (error instanceof BytedCliError) {
      if (error.kind === 'auth_required') {
        return {
          ok: false,
          code: 'auth_required',
          reason: 'auth_required',
          error: 'Run bytedcli auth login on the Orca host.'
        }
      }
      if (error.kind === 'not_installed') {
        return { ok: false, code: 'unknown', error: 'Install bytedcli on the Orca host.' }
      }
      if (
        error.kind === 'command_failed' &&
        !/already exists|duplicate|conflict/i.test(error.message)
      ) {
        return {
          ok: false,
          code: 'unknown',
          reason: 'create_failed',
          error: 'Codebase rejected MR creation. Check the selected branches and permissions.'
        }
      }
    }
  }
  // A timed-out submission may have succeeded. Reconcile once without another write.
  return withExistingPullRequest(UNCONFIRMED_PULL_REQUEST, existing)
}
