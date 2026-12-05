import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck } from '@phosphor-icons/react'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Switch } from '@/components/ui/Switch'
import { Badge } from '@/components/ui/Badge'
import { SkeletonRows } from '@/components/ui/Skeleton'
import { useToast } from '@/components/ui/Toast'
import { ErrorState } from '@/components/ErrorState'
import { settingsApi, settingsKeys } from '@/api/settings'
import { errorMessage } from '@/api/errors'

/** Global origin TLS certificate verification default (`origin_settings`). */
export function GlobalOriginTlsCard({
  canWrite,
  badge,
}: {
  canWrite: boolean
  badge?: ReactNode
}) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()

  const settings = useQuery({
    queryKey: settingsKeys.origin(),
    queryFn: () => settingsApi.getOrigin(),
  })

  const save = useMutation({
    mutationFn: (verify_cert: boolean) => settingsApi.saveOrigin({ verify_cert }),
    onSuccess: (row) => {
      queryClient.setQueryData(settingsKeys.origin(), row)
      toast.success(t('pages.settings.originSaved'))
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const data = settings.data

  return (
    <Card>
      <CardHeader
        title={t('pages.settings.originTls')}
        description={t('pages.settings.originTlsDescription')}
        action={
          <div className="flex items-center gap-2">
            {badge}
            {data && (
              <Badge tone={data.verify_cert ? 'success' : 'warning'} dot>
                {data.verify_cert
                  ? t('pages.settings.originVerifyOn')
                  : t('pages.settings.originVerifyOff')}
              </Badge>
            )}
          </div>
        }
      />
      <CardBody className="flex flex-col gap-4">
        {settings.isError && !data ? (
          <ErrorState
            variant="inline"
            error={settings.error}
            onRetry={() => settings.refetch()}
            retrying={settings.isFetching}
          />
        ) : !data ? (
          <SkeletonRows rows={1} columns={1} />
        ) : (
          <>
            <Switch
              checked={data.verify_cert}
              disabled={!canWrite || save.isPending}
              onCheckedChange={(next) => save.mutate(next)}
              label={t('pages.settings.originVerifyToggle')}
              description={t('pages.settings.originVerifyToggleHint')}
            />
            <p className="flex items-start gap-2 text-xs leading-relaxed text-fg-subtle">
              <ShieldCheck
                weight="duotone"
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              {t('pages.settings.originScopeHint')}
            </p>
          </>
        )}
      </CardBody>
    </Card>
  )
}
