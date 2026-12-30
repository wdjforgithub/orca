import type React from 'react'
import type { CodebaseReviewDetails as Details } from '#shared/codebase/codebase-remote'
import { getCheckStatusLabel } from '@/components/github/pr-check-presentation'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLinkFromAnchor } from '@/lib/browser/navigation/app-http-link-open'
import { CHECK_COLOR, CHECK_ICON, checkPresentationKey } from './check-presentation'

export function CodebaseReviewDetails({ details }: { details?: Details }): React.JSX.Element {
  const t = useTranslate()
  const { status, discussion } = details ?? {}
  return (
    <div className="space-y-2 break-words text-2xs">
      {status && (
        <>
          {status.checks.length < status.totalChecks && (
            <p>
              {t('checksPanel.codebase.partial', 'Showing {{shown}} of {{total}} checks', {
                shown: status.checks.length,
                total: status.totalChecks
              })}
            </p>
          )}
          {status.checks.map((check, index) => {
            const key = checkPresentationKey(check)
            const Icon = CHECK_ICON[key]
            return (
              <div key={index} className="flex items-center gap-2">
                <Icon className={`${CHECK_COLOR[key]} size-3.5 shrink-0`} />
                {check.url ? (
                  <a
                    href={check.url}
                    onClick={openAppHttpLinkFromAnchor}
                    className="min-w-0 hover:underline"
                  >
                    {check.name}
                  </a>
                ) : (
                  <span className="min-w-0">{check.name}</span>
                )}
                <span className="ml-auto shrink-0 text-muted-foreground">
                  {getCheckStatusLabel(check, t)}
                </span>
              </div>
            )
          })}
          {status.failedGates.length > 0 && (
            <p className="text-destructive">
              {t('checksPanel.codebase.blocked', 'Blocked by {{gates}}', {
                gates: status.failedGates.join(', ')
              })}
            </p>
          )}
          {status.approvalsRequired !== undefined && (
            <p>
              {t('checksPanel.codebase.required', 'Approvals required: {{required}}', {
                required: status.approvalsRequired
              })}
            </p>
          )}
          {status.reviewers.length > 0 && (
            <p>
              {t('checksPanel.codebase.reviewers', 'Reviewers: {{names}}', {
                names: status.reviewers.join(', ')
              })}
            </p>
          )}
          {status.approvedBy.length > 0 && (
            <p className="text-status-success">
              {t('checksPanel.codebase.approved', 'Approved by {{names}}', {
                names: status.approvedBy.join(', ')
              })}
            </p>
          )}
          {status.disapprovedBy.length > 0 && (
            <p className="text-destructive">
              {t('checksPanel.codebase.changes', 'Changes requested by {{names}}', {
                names: status.disapprovedBy.join(', ')
              })}
            </p>
          )}
        </>
      )}
      {discussion && (
        <details>
          <summary className="cursor-pointer">
            {t('checksPanel.codebase.comments', 'Recent comments ({{shown}}/{{total}})', {
              shown: discussion.comments.length,
              total: discussion.total
            })}
          </summary>
          {discussion.comments.map((comment, index) => (
            <div key={index} className="mt-2 border-t border-border pt-2">
              <p className="text-muted-foreground">
                {[comment.author, comment.status, comment.createdAt].filter(Boolean).join(' · ')}
              </p>
              <p className="whitespace-pre-wrap">{comment.text}</p>
            </div>
          ))}
        </details>
      )}
      {(!status || !discussion) && (
        <p className="text-muted-foreground">
          {t('checksPanel.codebase.retry', 'Refresh to load missing Codebase review details.')}
        </p>
      )}
    </div>
  )
}
