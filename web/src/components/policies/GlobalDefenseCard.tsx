import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, ShieldCheck, Warning } from '@phosphor-icons/react'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Switch } from '@/components/ui/Switch'
import { Badge } from '@/components/ui/Badge'
import { SkeletonRows } from '@/components/ui/Skeleton'
import { useToast } from '@/components/ui/Toast'
import { ErrorState } from '@/components/ErrorState'
import { apiProtectionApi, apiProtectionKeys } from '@/api/apiProtection'

/**
 * Global data-plane observation mode (`defense_settings.observation_mode`).
 * When on, every protection detects and logs without enforcing blocks or
 * challenges (mTLS, basic auth and paused sites stay enforced).
 */
export function GlobalObservationModeCard({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()

  const settings = useQuery({
    queryKey: apiProtectionKeys.defense(),
    queryFn: () => apiProtectionApi.getDefense(),
  })

  const save = useMutation({
    mutationFn: (payload: { observation_mode?: boolean }) =>
      apiProtectionApi.updateDefense(payload),
    onSuccess: (row) => {
      queryClient.setQueryData(apiProtectionKeys.defense(), row)
      toast.success(t('pages.settings.observationModeSaved'))
    },
  })

  const enabled = settings.data?.observation_mode ?? false

  return (
    <Card>
      <CardHeader
        title={t('pages.settings.observationMode')}
        description={t('pages.settings.observationModeDescription')}
        action={
          settings.data && (
            <Badge tone={enabled ? 'warning' : 'success'} dot>
              {enabled
                ? t('pages.settings.observationModeOn')
                : t('pages.settings.observationModeOff')}
            </Badge>
          )
        }
      />
      <CardBody className="flex flex-col gap-4">
        {settings.isError && !settings.data ? (
          <ErrorState
            variant="inline"
            error={settings.error}
            onRetry={() => settings.refetch()}
            retrying={settings.isFetching}
          />
        ) : !settings.data ? (
          <SkeletonRows rows={2} columns={2} />
        ) : (
          <>
            <Switch
              checked={enabled}
              disabled={!canWrite || save.isPending}
              onCheckedChange={(next) => save.mutate({ observation_mode: next })}
              label={t('pages.settings.observationModeToggle')}
              description={t('pages.settings.observationModeToggleHint')}
            />
            {enabled && (
              <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-[13px] text-fg">
                <Warning weight="duotone" className="mt-0.5 h-4 w-4 shrink-0 text-fg-warning" />
                {t('pages.settings.observationModeBanner')}
              </p>
            )}
            <p className="flex items-start gap-2 text-xs leading-relaxed text-fg-subtle">
              <Eye weight="duotone" className="mt-0.5 h-4 w-4 shrink-0" />
              {t('pages.settings.observationModeHint')}
            </p>
          </>
        )}
      </CardBody>
    </Card>
  )
}

/**
 * Global disconnected failover default (`defense_settings.default_fail_open`),
 * inherited by sites whose `failover_policy` is `inherit`.
 */
export function GlobalFailoverCard({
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
    queryKey: apiProtectionKeys.defense(),
    queryFn: () => apiProtectionApi.getDefense(),
  })

  const save = useMutation({
    mutationFn: (payload: { default_fail_open?: boolean }) =>
      apiProtectionApi.updateDefense(payload),
    onSuccess: (row) => {
      queryClient.setQueryData(apiProtectionKeys.defense(), row)
      toast.success(t('pages.settings.observationModeSaved'))
    },
  })

  const defaultFailOpen = settings.data?.default_fail_open ?? true

  return (
    <Card>
      <CardHeader
        title={t('pages.settings.defaultFailOpen')}
        description={t('pages.settings.defaultFailOpenHint')}
        action={
          <div className="flex items-center gap-2">
            {badge}
            {settings.data && (
              <Badge tone={defaultFailOpen ? 'success' : 'warning'} dot>
                {defaultFailOpen
                  ? t('globalPolicies.failOpenOn')
                  : t('globalPolicies.failClosedOn')}
              </Badge>
            )}
          </div>
        }
      />
      <CardBody className="flex flex-col gap-3">
        {settings.isError && !settings.data ? (
          <ErrorState
            variant="inline"
            error={settings.error}
            onRetry={() => settings.refetch()}
            retrying={settings.isFetching}
          />
        ) : !settings.data ? (
          <SkeletonRows rows={1} columns={1} />
        ) : (
          <>
            <Switch
              checked={defaultFailOpen}
              disabled={!canWrite || save.isPending}
              onCheckedChange={(next) => save.mutate({ default_fail_open: next })}
              label={t('pages.settings.defaultFailOpen')}
              description={t('pages.settings.defaultFailOpenHint')}
            />
            <p className="flex items-start gap-2 text-xs leading-relaxed text-fg-subtle">
              <ShieldCheck weight="duotone" className="mt-0.5 h-4 w-4 shrink-0" />
              {t('globalPolicies.failoverScopeHint')}
            </p>
          </>
        )}
      </CardBody>
    </Card>
  )
}
