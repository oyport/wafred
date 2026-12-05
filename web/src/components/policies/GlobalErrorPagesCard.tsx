import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowClockwise,
  ArrowsCounterClockwise,
  BracketsCurly,
  Code,
  Eye,
  FileHtml,
  Warning,
} from '@phosphor-icons/react'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Switch } from '@/components/ui/Switch'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { Badge } from '@/components/ui/Badge'
import { Dialog } from '@/components/ui/Dialog'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { SkeletonCard } from '@/components/ui/Skeleton'
import { useToast } from '@/components/ui/Toast'
import { ErrorState } from '@/components/ErrorState'
import {
  errorPagesApi,
  errorPageKeys,
  ERROR_PAGE_MESSAGES,
  CHALLENGE_PAGE_VARIABLES,
  ERROR_PAGE_VARIABLES,
  defaultChallengePageTemplate,
  defaultErrorPageTemplate,
  renderErrorPagePreview,
} from '@/api/errorPages'
import { errorMessage } from '@/api/errors'
import { cn } from '@/lib/utils'
import {
  ERROR_PAGE_CONTENT_TYPE_LABELS,
  ERROR_PAGE_CONTENT_TYPES,
  type ErrorPage,
  type ErrorPageContentType,
  type ErrorPageScope,
} from '@/api/types'
import {
  UNMATCHED_HOST_STATUS_CODES,
  asErrorPageScope,
  defaultStatusCodeForScope,
  filterErrorPagesByScope,
  statusCodesForScope,
} from '@/lib/errorPageScope'

interface ErrorPageEditor {
  status_code: number
  name: string
  content_type: ErrorPageContentType
  body_template: string
  enabled: boolean
  scope: ErrorPageScope
  existingId: string | null
}

/**
 * Global custom error and challenge page templates (`error_pages`).
 */
export function GlobalErrorPagesCard({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [scope, setScope] = useState<ErrorPageScope>('site')
  const [editor, setEditor] = useState<ErrorPageEditor | null>(null)
  const [pendingReset, setPendingReset] = useState<ErrorPageEditor | null>(null)
  const [pendingDelete, setPendingDelete] = useState<ErrorPage | null>(null)

  const pagesQuery = useQuery({
    queryKey: errorPageKeys.list(scope),
    queryFn: () => errorPagesApi.list(scope),
    select: (res) => filterErrorPagesByScope(res.items, scope),
  })

  const scopeStatusCodes = statusCodesForScope(scope)

  const byStatus = useMemo(() => {
    const map = new Map<number, ErrorPage>()
    for (const p of pagesQuery.data ?? []) map.set(p.status_code, p)
    return map
  }, [pagesQuery.data])

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: errorPageKeys.all })
  }

  const save = useMutation({
    mutationFn: (state: ErrorPageEditor) =>
      state.existingId
        ? errorPagesApi.update(state.existingId, {
            status_code: state.status_code,
            name: state.name,
            content_type: state.content_type,
            body_template: state.body_template,
            enabled: state.enabled,
            scope: state.scope,
          })
        : errorPagesApi.upsert({
            status_code: state.status_code,
            name: state.name,
            content_type: state.content_type,
            body_template: state.body_template,
            enabled: state.enabled,
            scope: state.scope,
          }),
    onSuccess: () => {
      toast.success(t('pages.errorPages.saved'))
      setEditor(null)
      invalidate()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const toggle = useMutation({
    mutationFn: ({ page, enabled }: { page: ErrorPage; enabled: boolean }) =>
      errorPagesApi.update(page.id, { enabled }),
    onSuccess: () => invalidate(),
  })

  const remove = useMutation({
    mutationFn: (id: string) => errorPagesApi.delete(id),
    onSuccess: () => {
      toast.success(t('pages.errorPages.deleted'))
      setPendingDelete(null)
      setEditor(null)
      invalidate()
    },
  })

  const challengePageName = t('pages.errorPages.challengePageName')
  const genericChallengeNames = new Set([
    'Service Unavailable',
    '503 Service Unavailable',
    '503 · Service Unavailable',
  ])
  const pageNameFor = (
    page: { name?: string } | undefined,
    pageScope: ErrorPageScope,
    statusCode: number,
  ) => {
    if (pageScope === 'challenge') {
      const name = page?.name?.trim()
      return name && !genericChallengeNames.has(name) ? name : challengePageName
    }
    return page?.name || ERROR_PAGE_MESSAGES[statusCode] || String(statusCode)
  }

  const openEditor = (statusCode: number, editorScope: ErrorPageScope = scope) => {
    const existing = byStatus.get(statusCode)
    setEditor({
      status_code: statusCode,
      name: pageNameFor(existing, editorScope, statusCode),
      content_type:
        editorScope === 'challenge'
          ? 'text/html'
          : ((existing?.content_type as ErrorPageContentType) ?? 'text/html'),
      body_template:
        existing?.body_template ??
        (editorScope === 'challenge'
          ? defaultChallengePageTemplate()
          : defaultErrorPageTemplate(
              statusCode,
              (existing?.content_type as ErrorPageContentType) ?? 'text/html',
            )),
      enabled: existing?.enabled ?? true,
      scope: asErrorPageScope(existing?.scope ?? editorScope),
      existingId: existing?.id ?? null,
    })
  }

  const previewHtml = editor
    ? renderErrorPagePreview(
        editor.body_template,
        editor.status_code,
        editor.scope,
      )
    : ''

  return (
    <>
      <Card>
        <CardHeader
          title={t('pages.errorPages.title')}
          description={t('pages.errorPages.description')}
          action={
            <Button
              variant="secondary"
              size="sm"
              loading={pagesQuery.isFetching}
              onClick={() => pagesQuery.refetch()}
              icon={<ArrowClockwise weight="duotone" className="h-4 w-4" />}
            >
              {t('common.refresh')}
            </Button>
          }
        />
        <CardBody>
          <div
            className="mb-4 inline-flex rounded-lg border border-line bg-recessed p-0.5"
            role="tablist"
            aria-label={t('pages.errorPages.scopeLabel')}
          >
            {(
              [
                { value: 'site', label: t('pages.errorPages.scopeSite') },
                { value: 'unmatched_host', label: t('pages.errorPages.scopeUnmatched') },
                { value: 'challenge', label: t('pages.errorPages.scopeChallenge') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={scope === tab.value}
                onClick={() => setScope(tab.value)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors',
                  scope === tab.value
                    ? 'bg-elevated text-fg shadow-sm'
                    : 'text-fg-subtle hover:text-fg',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {scope === 'unmatched_host' && (
            <p className="mb-4 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/8 p-2.5 text-xs text-fg">
              <Warning weight="duotone" className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>
                {t('pages.errorPages.scopeUnmatchedHint')}
                {t('pages.errorPages.scopeUnmatchedFallback')}
              </span>
            </p>
          )}
          {scope === 'challenge' && (
            <p className="mb-4 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/8 p-2.5 text-xs text-fg">
              <Warning weight="duotone" className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>{t('pages.errorPages.scopeChallengeHint')}</span>
            </p>
          )}
          {pagesQuery.isError && !pagesQuery.data ? (
            <ErrorState
              error={pagesQuery.error}
              onRetry={() => pagesQuery.refetch()}
              retrying={pagesQuery.isFetching}
            />
          ) : pagesQuery.isPending ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {scopeStatusCodes.map((c) => (
                <SkeletonCard key={c} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {scopeStatusCodes.map((code) => {
                const page = byStatus.get(code)
                const customized = Boolean(page)
                return (
                  <Card
                    key={code}
                    interactive
                    padded
                    onClick={() => canWrite && openEditor(code)}
                    className={cn('cursor-pointer', !canWrite && 'cursor-default')}
                  >
                    <div className="flex flex-col gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={cn(
                            'flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-lg font-bold tabular-nums',
                            page?.enabled
                              ? 'bg-brand-soft text-fg-brand-strong'
                              : 'bg-recessed text-fg-subtle',
                          )}
                        >
                          {code}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-fg-strong">
                            {pageNameFor(page, scope, code)}
                          </p>
                          <p className="mt-0.5 text-xs uppercase tracking-wide text-fg-subtle">
                            {scope === 'challenge'
                              ? t('pages.errorPages.challengeTemplate')
                              : (page?.content_type ?? 'text/html')}
                          </p>
                        </div>
                      </div>
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {customized &&
                          asErrorPageScope(page?.scope) === 'unmatched_host' && (
                            <Badge
                              tone="warning"
                              size="sm"
                              className="max-w-full break-words"
                              style={{ whiteSpace: 'normal' }}
                            >
                              {t('pages.errorPages.scopeUnmatched')}
                            </Badge>
                          )}
                        {customized ? (
                          <Badge tone="brand" size="sm">
                            {t('pages.errorPages.customized')}
                          </Badge>
                        ) : (
                          <Badge tone="neutral" size="sm">
                            {t('pages.errorPages.default')}
                          </Badge>
                        )}
                      </span>
                    </div>
                    <div className="mt-4 flex items-center justify-between">
                      <span className="text-xs text-fg-subtle">
                        {customized
                          ? t('pages.errorPages.clickToEdit')
                          : t('pages.errorPages.clickToCreate')}
                      </span>
                      {page && (
                        <span onClick={(e) => e.stopPropagation()}>
                          <Switch
                            size="sm"
                            checked={page.enabled}
                            disabled={!canWrite || toggle.isPending}
                            aria-label={`${t('common.enabled')}: ${code}`}
                            onCheckedChange={(enabled) => toggle.mutate({ page, enabled })}
                          />
                        </span>
                      )}
                    </div>
                  </Card>
                )
              })}
            </div>
          )}
        </CardBody>
      </Card>

      <Dialog
        open={editor !== null}
        onClose={save.isPending ? () => undefined : () => setEditor(null)}
        size="lg"
        title={
          editor
            ? editor.scope === 'challenge'
              ? `${editor.status_code} · ${challengePageName}`
              : `${editor.status_code} · ${t('pages.errorPages.editTitle')}`
            : ''
        }
        description={t('pages.errorPages.editDescription')}
        className="max-w-4xl"
        footer={
          editor && (
            <>
              {editor.existingId && canWrite && (
                <Button
                  variant="ghost"
                  className="mr-auto hover:text-fg-danger"
                  onClick={() => {
                    const page = byStatus.get(editor.status_code)
                    if (page) setPendingDelete(page)
                  }}
                  icon={<FileHtml weight="duotone" className="h-4 w-4" />}
                >
                  {t('pages.errorPages.delete')}
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => setPendingReset(editor)}
                icon={<ArrowsCounterClockwise weight="duotone" className="h-4 w-4" />}
              >
                {t('pages.errorPages.resetDefault')}
              </Button>
              <Button variant="ghost" onClick={() => setEditor(null)} disabled={save.isPending}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={() => editor && save.mutate(editor)}
                loading={save.isPending}
              >
                {t('common.save')}
              </Button>
            </>
          )
        }
      >
        {editor && (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input
                label={t('pages.errorPages.pageName')}
                value={editor.name}
                onChange={(e) => setEditor({ ...editor, name: e.target.value })}
              />
              <Select
                label={t('pages.errorPages.contentType')}
                value={editor.content_type}
                disabled={editor.scope === 'challenge'}
                options={ERROR_PAGE_CONTENT_TYPES.map((c) => ({
                  value: c,
                  label: ERROR_PAGE_CONTENT_TYPE_LABELS[c] ?? c.toUpperCase(),
                }))}
                onChange={(e) => {
                  const content_type = e.target.value as ErrorPageContentType
                  setEditor({ ...editor, content_type })
                }}
              />
              <div className="flex items-end pb-1">
                <Switch
                  checked={editor.enabled}
                  onCheckedChange={(enabled) => setEditor({ ...editor, enabled })}
                  label={t('common.enabled')}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Select
                label={t('pages.errorPages.scopeLabel')}
                value={editor.scope}
                options={[
                  { value: 'site', label: t('pages.errorPages.scopeSite') },
                  { value: 'unmatched_host', label: t('pages.errorPages.scopeUnmatched') },
                  { value: 'challenge', label: t('pages.errorPages.scopeChallenge') },
                ]}
                onChange={(e) => {
                  const nextScope = e.target.value as ErrorPageScope
                  setEditor((prev) => {
                    if (!prev) return prev
                    const toChallenge =
                      nextScope === 'challenge' && prev.scope !== 'challenge'
                    const fromChallenge =
                      prev.scope === 'challenge' && nextScope !== 'challenge'
                    const statusCode = defaultStatusCodeForScope(
                      nextScope,
                      prev.status_code,
                    )
                    const contentType = toChallenge ? 'text/html' : prev.content_type
                    return {
                      ...prev,
                      scope: nextScope,
                      status_code: statusCode,
                      content_type: contentType,
                      body_template: toChallenge
                        ? defaultChallengePageTemplate()
                        : fromChallenge
                          ? defaultErrorPageTemplate(statusCode, contentType)
                          : prev.body_template,
                    }
                  })
                }}
              />
              {editor.scope === 'unmatched_host' && (
                <Select
                  label={t('pages.errorPages.statusCode')}
                  value={String(editor.status_code)}
                  options={UNMATCHED_HOST_STATUS_CODES.map((c) => ({
                    value: String(c),
                    label: `${c} · ${ERROR_PAGE_MESSAGES[c] ?? String(c)}`,
                  }))}
                  onChange={(e) =>
                    setEditor({ ...editor, status_code: Number(e.target.value) })
                  }
                />
              )}
              {editor.scope === 'unmatched_host' && (
                <p className="self-end pb-1.5 text-xs text-fg-subtle">
                  {t('pages.errorPages.scopeUnmatchedHint')}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1fr_220px]">
              <div className="flex flex-col gap-1.5">
                <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                  <Code weight="duotone" className="h-4 w-4" />
                  {t('pages.errorPages.template')}
                </span>
                <Textarea
                  mono
                  rows={18}
                  value={editor.body_template}
                  onChange={(e) => setEditor({ ...editor, body_template: e.target.value })}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                  <Eye weight="duotone" className="h-4 w-4" />
                  {t('pages.errorPages.preview')}
                </span>
                <div className="h-[388px] overflow-hidden rounded-md border border-line bg-white">
                  {editor.content_type === 'text/html' ? (
                    <iframe
                      title={t('pages.errorPages.preview')}
                      className="h-full w-full"
                      sandbox=""
                      srcDoc={previewHtml}
                    />
                  ) : (
                    <pre className="pw-mono h-full w-full overflow-auto bg-recessed p-3 text-xs text-fg">
                      {previewHtml}
                    </pre>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                  <BracketsCurly weight="duotone" className="h-4 w-4" />
                  {t('pages.errorPages.variables')}
                </span>
                {editor.scope === 'unmatched_host' && (
                  <p className="flex flex-wrap items-center gap-1 text-xs text-fg-subtle">
                    {t('pages.errorPages.scopeUnmatchedVars')}
                    <code className="pw-mono text-brand">{'{{host}}'}</code>
                    <code className="pw-mono text-brand">{'{{request_id}}'}</code>
                  </p>
                )}
                <div className="flex max-h-[388px] flex-col gap-1 overflow-y-auto rounded-md border border-line bg-recessed/40 p-2">
                  {(editor.scope === 'challenge'
                    ? CHALLENGE_PAGE_VARIABLES
                    : ERROR_PAGE_VARIABLES
                  ).map((v) => (
                    <button
                      key={v.name}
                      type="button"
                      title={v.description}
                      onClick={() =>
                        setEditor((e) =>
                          e
                            ? {
                                ...e,
                                body_template: `${e.body_template}${
                                  v.name === 'challenge_scripts'
                                    ? '{{ challenge_scripts | safe }}'
                                    : `{{${v.name}}}`
                                }`,
                              }
                            : e,
                        )
                      }
                      className="group flex flex-col items-start rounded px-1.5 py-1 text-left transition-colors hover:bg-elevated"
                    >
                      <span className="pw-mono text-xs text-brand">{`{{${v.name}}}`}</span>
                      <span className="text-[11px] leading-tight text-fg-subtle">
                        {v.description}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={pendingReset !== null}
        onClose={() => setPendingReset(null)}
        tone="primary"
        onConfirm={() => {
          if (!pendingReset) return
          setEditor({
            ...pendingReset,
            content_type: pendingReset.content_type,
            body_template:
              pendingReset.scope === 'challenge'
                ? defaultChallengePageTemplate()
                : defaultErrorPageTemplate(
                    pendingReset.status_code,
                    pendingReset.content_type,
                  ),
          })
          setPendingReset(null)
        }}
        title={t('pages.errorPages.resetTitle')}
        description={t('pages.errorPages.resetDescription')}
        confirmLabel={t('pages.errorPages.resetDefault')}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => pendingDelete && remove.mutate(pendingDelete.id)}
        title={t('pages.errorPages.deleteTitle')}
        description={t('pages.errorPages.deleteDescription')}
        confirmLabel={t('common.delete')}
        loading={remove.isPending}
      />
    </>
  )
}
