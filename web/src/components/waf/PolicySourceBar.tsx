import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  GlobeHemisphereWest,
  SlidersHorizontal,
} from '@phosphor-icons/react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { cn } from '@/lib/utils'

export interface PolicySourceBarProps {
  /** True when the section currently inherits the deployment-wide default. */
  inherit: boolean
  /** Whether the current user has write permission for this site. */
  canWrite: boolean
  /** True while an inherit/custom toggle mutation is in flight. */
  loading?: boolean
  /** Deep link to the matching section on `/policies/security` or `/policies/delivery`. */
  globalLink: string
  /** Optional extra note shown underneath (e.g. "Under Attack Mode is always per-site"). */
  note?: string
  /** Switch from global inheritance to a site-specific copy (snapshots current global values). */
  onSwitchToCustom: () => void
  /** Discard site-specific overrides and follow global defaults again. */
  onSwitchToInherit: () => void
  className?: string
}

/**
 * Unified inheritance banner rendered at the top of every site-level policy
 * panel that supports global default inheritance.
 */
export function PolicySourceBar({
  inherit,
  canWrite,
  loading = false,
  globalLink,
  note,
  onSwitchToCustom,
  onSwitchToInherit,
  className,
}: PolicySourceBarProps) {
  const { t } = useTranslation()
  const [confirmInherit, setConfirmInherit] = useState(false)

  return (
    <>
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-[13px]',
          inherit
            ? 'border-brand/35 bg-brand-soft/60 text-fg'
            : 'border-line bg-recessed/70 text-fg',
          className,
        )}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          {inherit ? (
            <GlobeHemisphereWest
              weight="duotone"
              className="mt-0.5 h-4 w-4 shrink-0 text-fg-brand-strong"
            />
          ) : (
            <SlidersHorizontal
              weight="duotone"
              className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle"
            />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={inherit ? 'brand' : 'neutral'} size="sm">
                {inherit
                  ? t('policySource.followingGlobal')
                  : t('policySource.siteCustom')}
              </Badge>
              <span className="text-xs text-fg-subtle">
                {inherit
                  ? t('policySource.followingGlobalHint')
                  : t('policySource.siteCustomHint')}
              </span>
            </div>
            {note && (
              <p className="mt-1 text-xs text-fg-subtle">{note}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link
            to={globalLink}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-fg-brand-strong hover:underline"
          >
            {t('policySource.editGlobal')}
            <ArrowSquareOut weight="duotone" className="h-3.5 w-3.5" />
          </Link>
          {canWrite &&
            (inherit ? (
              <Button
                size="sm"
                variant="secondary"
                loading={loading}
                onClick={onSwitchToCustom}
              >
                {t('policySource.switchToCustom')}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                loading={loading}
                icon={<ArrowCounterClockwise weight="duotone" className="h-3.5 w-3.5" />}
                onClick={() => setConfirmInherit(true)}
              >
                {t('policySource.restoreGlobal')}
              </Button>
            ))}
        </div>
      </div>

      <ConfirmDialog
        open={confirmInherit}
        onClose={() => setConfirmInherit(false)}
        tone="primary"
        loading={loading}
        title={t('policySource.restoreGlobalTitle')}
        description={t('policySource.restoreGlobalDescription')}
        confirmLabel={t('policySource.restoreGlobal')}
        onConfirm={() => {
          setConfirmInherit(false)
          onSwitchToInherit()
        }}
      />
    </>
  )
}
