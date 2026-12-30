export const DOUBAO_SHARED_SERVICE_RECOVERY =
  'Doubao could not connect to its shared CLI service. When other Doubao CLI sessions finish, close them on that host and retry.'

export function isDoubaoSharedServiceFailure(text: string | undefined): boolean {
  return /^[ \t]*(?:error:[ \t]*)?(?:service_unavailable\b|\u65e0\u6cd5\u542f\u52a8\u4e3b\u4efb\u52a1)/im.test(
    text ?? ''
  )
}
