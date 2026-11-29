import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Info } from '@phosphor-icons/react'
import { PageHeader } from '@/components/PageHeader'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { QuickNav } from '@/components/ui/QuickNav'
import { Switch } from '@/components/ui/Switch'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { PillMultiSelect } from '@/components/ui/MultiSelect'
import { SkeletonRows } from '@/components/ui/Skeleton'
import { useToast } from '@/components/ui/Toast'
import { ErrorState } from '@/components/ErrorState'
import {
  useAnyUnsaved,
  useRegisterUnsaved,
  useUnsavedGuard,
} from '@/hooks/useUnsavedGuard'
import { useCanWrite } from '@/hooks'
import { useAuthStore } from '@/stores/authStore'
import { GlobalFailoverCard } from '@/components/policies/GlobalDefenseCard'
import { GlobalOriginTlsCard } from '@/components/policies/GlobalOriginTlsCard'
import { GlobalCacheCard } from '@/components/policies/GlobalCacheCard'
import { GlobalErrorPagesCard } from '@/components/policies/GlobalErrorPagesCard'
import { InheritanceBadge } from '@/components/policies/InheritanceBadge'
import { globalPoliciesApi, globalPolicyKeys } from '@/api/globalPolicies'
import { ipGroupKeys, ipGroupsApi } from '@/api/ipGroups'
import { errorMessage } from '@/api/errors'
import { TRUSTED_HEADER_OPTIONS } from '@/pages/sites/basic/types'
import {
  TLS_VERSIONS,
  type CacheTypeCategory,
  type CacheTypePolicy,
  type GlobalPoliciesResponse,
  type GlobalProxyTrustDefaults,
  type GlobalTlsDefaults,
  type IpGroupResponse,
  type UpdateGlobalPoliciesRequest,
} from '@/api/types'

const DELIVERY_NAV = [
  { id: 'proxy-trust', labelKey: 'globalPolicies.sections.proxyTrust' },
  { id: 'tls', labelKey: 'globalPolicies.sections.tls' },
  { id: 'origin-resilience', labelKey: 'globalPolicies.sections.originResilience' },
  { id: 'cache', labelKey: 'globalPolicies.sections.cache' },
  { id: 'error-pages', labelKey: 'pages.settings.errorPages', adminOnly: true },
]

const POLICY_CATEGORIES = [
  'web_assets',
  'image',
  'media',
  'other',
  'html',
] as const

type PolicyCategoryKey = (typeof POLICY_CATEGORIES)[number]

const DEFAULT_CACHE_TYPE_POLICY: CacheTypePolicy = {
  web_assets: {
    enabled: true,
    edge_ttl_seconds: 7 * 86400,
    browser_ttl_seconds: 3600,
    extensions: [
      'css', 'js', 'mjs', 'map', 'ico', 'cur',
      'woff', 'woff2', 'ttf', 'otf', 'eot',
    ],
  },
  image: {
    enabled: true,
    edge_ttl_seconds: 30 * 86400,
    browser_ttl_seconds: 86400,
    extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp'],
  },
  media: {
    enabled: true,
    edge_ttl_seconds: 30 * 86400,
    browser_ttl_seconds: 86400,
    extensions: [
      'mp4', 'webm', 'ogv', 'mov', 'm3u8', 'ts',
      'mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac',
    ],
  },
  other: { enabled: false, edge_ttl_seconds: 0, browser_ttl_seconds: 0, extensions: [] },
  html: {
    enabled: true,
    edge_ttl_seconds: 600,
    browser_ttl_seconds: 60,
    extensions: ['html', 'htm', 'xhtml'],
  },
}

/**
 * Global Delivery, TLS & Cache Policy (`/policies/delivery`).
 *
 * Centralizes trusted proxy/CDN headers, TLS protocol/HSTS baseline, origin
 * certificate verification & failover resilience, downstream timeout, global
 * cache ceiling + default cache type policy, and custom error/challenge pages.
 */
export function GlobalDeliveryPolicyPage() {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const canWrite = useCanWrite()
  const isAdmin = useAuthStore((s) => s.user?.role) === 'admin'
  const unsavedDialog = useUnsavedGuard(useAnyUnsaved())

  const defaultsQuery = useQuery({
    queryKey: globalPolicyKeys.defaults(),
    queryFn: () => globalPoliciesApi.get(),
  })

  const ipGroupsQuery = useQuery({
    queryKey: ipGroupKeys.list(),
    queryFn: () => ipGroupsApi.list({ page_size: 200 }),
  })

  const save = useMutation({
    mutationFn: (payload: UpdateGlobalPoliciesRequest) =>
      globalPoliciesApi.update(payload),
    onSuccess: (updated) => {
      queryClient.setQueryData(globalPolicyKeys.defaults(), updated)
      toast.success(t('globalPolicies.saved'))
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const navItems = useMemo(
    () =>
      DELIVERY_NAV.filter((item) => !item.adminOnly || isAdmin).map((item) => ({
        id: item.id,
        label: t(item.labelKey),
      })),
    [t, isAdmin],
  )

  const data = defaultsQuery.data
  const ipGroups = ipGroupsQuery.data?.items ?? []

  return (
    <div className="animate-slide-up">
      {unsavedDialog}
      <PageHeader
        title={t('globalPolicies.deliveryTitle')}
        description={t('globalPolicies.deliveryDescription')}
      />

      <div className="flex max-w-6xl items-start gap-8">
        <QuickNav ariaLabel={t('globalPolicies.quickNav')} items={navItems} />
        <div className="flex min-w-0 max-w-4xl flex-1 flex-col gap-4">
          {defaultsQuery.isError && !data ? (
            <ErrorState
              variant="inline"
              error={defaultsQuery.error}
              onRetry={() => defaultsQuery.refetch()}
              retrying={defaultsQuery.isFetching}
            />
          ) : !data ? (
            <Card padded>
              <SkeletonRows rows={6} columns={2} />
            </Card>
          ) : (
            <>
              <section id="proxy-trust" className="scroll-mt-6">
                <GlobalProxyTrustCard
                  data={data}
                  ipGroups={ipGroups}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(proxy_trust) => save.mutateAsync({ proxy_trust })}
                />
              </section>

              <section id="tls" className="scroll-mt-6">
                <GlobalTlsCard
                  data={data}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(tls) => save.mutateAsync({ tls })}
                />
              </section>

              <section id="origin-resilience" className="scroll-mt-6 flex flex-col gap-4">
                {isAdmin && (
                  <GlobalOriginTlsCard
                    canWrite={canWrite}
                    badge={
                      <InheritanceBadge
                        inheriting={data.inheritance_stats.origin_verify_cert}
                        total={data.inheritance_stats.total_sites}
                      />
                    }
                  />
                )}
                {isAdmin && (
                  <GlobalFailoverCard
                    canWrite={canWrite}
                    badge={
                      <InheritanceBadge
                        inheriting={data.inheritance_stats.failover}
                        total={data.inheritance_stats.total_sites}
                      />
                    }
                  />
                )}
                <GlobalDownstreamTimeoutCard
                  data={data}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(downstream_timeout_secs) =>
                    save.mutateAsync({ downstream_timeout_secs })
                  }
                />
              </section>

              <section id="cache" className="scroll-mt-6 flex flex-col gap-4">
                {isAdmin && <GlobalCacheCard canWrite={canWrite} />}
                <GlobalCacheTypePolicyCard
                  data={data}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(cache_type_policy) =>
                    save.mutateAsync({ cache_type_policy })
                  }
                />
              </section>

              {isAdmin && (
                <section id="error-pages" className="scroll-mt-6">
                  <GlobalErrorPagesCard canWrite={canWrite} />
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/* ── Global Trusted Proxy / CDN defaults ────────────────────────────── */

function GlobalProxyTrustCard({
  data,
  ipGroups,
  canWrite,
  saving,
  onSave,
}: {
  data: GlobalPoliciesResponse
  ipGroups: IpGroupResponse[]
  canWrite: boolean
  saving: boolean
  onSave: (proxy: GlobalProxyTrustDefaults) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<GlobalProxyTrustDefaults>(data.proxy_trust)
  const [rangesText, setRangesText] = useState(
    data.proxy_trust.trusted_proxy_ranges.join('\n'),
  )
  const [dirty, setDirty] = useState(false)
  const [lastSynced, setLastSynced] = useState(data.proxy_trust)

  if (data.proxy_trust !== lastSynced) {
    setLastSynced(data.proxy_trust)
    setDraft(data.proxy_trust)
    setRangesText(data.proxy_trust.trusted_proxy_ranges.join('\n'))
    setDirty(false)
  }

  useRegisterUnsaved(dirty)

  const patch = (next: Partial<GlobalProxyTrustDefaults>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setDirty(true)
  }

  const handleSave = async () => {
    const trusted_proxy_ranges = rangesText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean)
    await onSave({ ...draft, trusted_proxy_ranges })
    setDirty(false)
  }

  return (
    <Card>
      <CardHeader
        title={t('pages.basic.proxyTrust.title')}
        description={t('globalPolicies.proxyTrust.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.proxy_trust}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-col gap-4">
        <Switch
          checked={draft.trust_proxy_headers}
          disabled={!canWrite}
          onCheckedChange={(trust_proxy_headers) =>
            patch({ trust_proxy_headers })
          }
          label={t('pages.basic.proxyTrust.enabled')}
          description={t('pages.basic.proxyTrust.enabledHint')}
        />

        {draft.trust_proxy_headers && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select
                label={t('pages.basic.proxyTrust.header')}
                value={draft.trusted_header || 'x-forwarded-for'}
                disabled={!canWrite}
                options={TRUSTED_HEADER_OPTIONS.map((o) => ({
                  value: o.value,
                  label: t(o.labelKey),
                }))}
                onChange={(e) => patch({ trusted_header: e.target.value })}
              />
              <div className="flex items-end pb-1">
                <Switch
                  checked={draft.trust_last_hop}
                  disabled={!canWrite}
                  onCheckedChange={(trust_last_hop) => patch({ trust_last_hop })}
                  label={t('pages.basic.proxyTrust.lastHop')}
                />
              </div>
            </div>

            {ipGroups.length > 0 && (
              <PillMultiSelect
                label={t('pages.basic.proxyTrust.groups')}
                disabled={!canWrite}
                options={ipGroups.map((g) => ({ value: g.id, label: g.name }))}
                value={draft.trusted_proxy_group_ids}
                onChange={(trusted_proxy_group_ids) =>
                  patch({ trusted_proxy_group_ids })
                }
              />
            )}

            <Textarea
              label={t('pages.basic.proxyTrust.ranges')}
              mono
              rows={3}
              disabled={!canWrite}
              value={rangesText}
              placeholder={'10.0.0.0/8\n173.245.48.0/20'}
              onChange={(e) => {
                setRangesText(e.target.value)
                setDirty(true)
              }}
            />
          </>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          <Button
            variant="primary"
            size="sm"
            disabled={!canWrite || !dirty}
            loading={saving}
            onClick={() => void handleSave()}
          >
            {t('common.save')}
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}

/* ── Global TLS Protocol & HSTS defaults ────────────────────────────── */

function GlobalTlsCard({
  data,
  canWrite,
  saving,
  onSave,
}: {
  data: GlobalPoliciesResponse
  canWrite: boolean
  saving: boolean
  onSave: (tls: GlobalTlsDefaults) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<GlobalTlsDefaults>(data.tls)
  const [dirty, setDirty] = useState(false)
  const [lastSynced, setLastSynced] = useState(data.tls)

  if (data.tls !== lastSynced) {
    setLastSynced(data.tls)
    setDraft(data.tls)
    setDirty(false)
  }

  useRegisterUnsaved(dirty)

  const patch = (next: Partial<GlobalTlsDefaults>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setDirty(true)
  }

  const handleSave = async () => {
    await onSave(draft)
    setDirty(false)
  }

  return (
    <Card>
      <CardHeader
        title={t('globalPolicies.tls.title')}
        description={t('globalPolicies.tls.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.tls}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-col gap-5">
        <p className="flex items-start gap-2 rounded-md border border-line bg-recessed px-3 py-2 text-xs text-fg-subtle">
          <Info weight="duotone" className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
          {t('globalPolicies.tls.certScopeNote')}
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t('globalPolicies.tls.minVersion')}
            value={draft.min_tls_version}
            disabled={!canWrite}
            options={TLS_VERSIONS.map((v) => ({ value: v, label: `TLS ${v}` }))}
            onChange={(e) => patch({ min_tls_version: e.target.value })}
          />
          <Select
            label={t('globalPolicies.tls.maxVersion')}
            value={draft.max_tls_version ?? ''}
            disabled={!canWrite}
            options={[
              { value: '', label: t('globalPolicies.tls.unlimited') },
              ...TLS_VERSIONS.map((v) => ({ value: v, label: `TLS ${v}` })),
            ]}
            onChange={(e) =>
              patch({ max_tls_version: e.target.value || null })
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Switch
            checked={draft.always_use_https}
            disabled={!canWrite}
            onCheckedChange={(always_use_https) => patch({ always_use_https })}
            label={t('globalPolicies.tls.alwaysHttps')}
          />
          <Switch
            checked={draft.hsts_enabled}
            disabled={!canWrite}
            onCheckedChange={(hsts_enabled) => patch({ hsts_enabled })}
            label={t('globalPolicies.tls.hstsEnabled')}
          />
        </div>

        {draft.hsts_enabled && (
          <Input
            type="number"
            min={0}
            max={63072000}
            className="max-w-xs"
            label={t('globalPolicies.tls.hstsMaxAge')}
            value={String(draft.hsts_max_age)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ hsts_max_age: Math.max(0, Number(e.target.value) || 0) })
            }
          />
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Switch
            checked={draft.http1_enabled}
            disabled={!canWrite}
            onCheckedChange={(http1_enabled) => patch({ http1_enabled })}
            label="HTTP/1.1"
          />
          <Switch
            checked={draft.http2_enabled}
            disabled={!canWrite}
            onCheckedChange={(http2_enabled) => patch({ http2_enabled })}
            label="HTTP/2"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          <Button
            variant="primary"
            size="sm"
            disabled={!canWrite || !dirty}
            loading={saving}
            onClick={() => void handleSave()}
          >
            {t('common.save')}
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}

/* ── Global Downstream Timeout defaults ─────────────────────────────── */

function GlobalDownstreamTimeoutCard({
  data,
  canWrite,
  saving,
  onSave,
}: {
  data: GlobalPoliciesResponse
  canWrite: boolean
  saving: boolean
  onSave: (seconds: number) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(String(data.downstream_timeout_secs))
  const [lastSynced, setLastSynced] = useState(data.downstream_timeout_secs)

  if (data.downstream_timeout_secs !== lastSynced) {
    setLastSynced(data.downstream_timeout_secs)
    setDraft(String(data.downstream_timeout_secs))
  }

  const parsed = Number(draft)
  const valid =
    /^\d+$/.test(draft.trim()) &&
    Number.isInteger(parsed) &&
    parsed >= 1 &&
    parsed <= 3600
  const dirty = valid && parsed !== data.downstream_timeout_secs
  useRegisterUnsaved(dirty)

  return (
    <Card>
      <CardHeader
        title={t('pages.basic.downstreamTimeout.title')}
        description={t('globalPolicies.downstreamTimeout.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.downstream_timeout}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-wrap items-end gap-4">
        <Input
          type="number"
          className="w-36 text-right"
          min={1}
          max={3600}
          disabled={!canWrite || saving}
          label={t('pages.basic.downstreamTimeout.label')}
          hint={t('pages.basic.downstreamTimeout.hint')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button
          variant="primary"
          size="sm"
          disabled={!canWrite || !dirty}
          loading={saving}
          onClick={() => void onSave(parsed)}
        >
          {t('common.save')}
        </Button>
      </CardBody>
    </Card>
  )
}

/* ── Global Default Cache Type Policy ───────────────────────────────── */

function GlobalCacheTypePolicyCard({
  data,
  canWrite,
  saving,
  onSave,
}: {
  data: GlobalPoliciesResponse
  canWrite: boolean
  saving: boolean
  onSave: (policy: CacheTypePolicy | null) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [policy, setPolicy] = useState<CacheTypePolicy | null>(
    data.cache_type_policy,
  )
  const [dirty, setDirty] = useState(false)
  const [lastSynced, setLastSynced] = useState(data.cache_type_policy)

  if (data.cache_type_policy !== lastSynced) {
    setLastSynced(data.cache_type_policy)
    setPolicy(data.cache_type_policy)
    setDirty(false)
  }

  useRegisterUnsaved(dirty)

  const updateCat = (
    key: PolicyCategoryKey,
    patch: Partial<CacheTypeCategory>,
  ) => {
    setPolicy((prev) => {
      const base = prev ?? DEFAULT_CACHE_TYPE_POLICY
      return { ...base, [key]: { ...base[key], ...patch } }
    })
    setDirty(true)
  }

  const handleSave = async () => {
    await onSave(policy)
    setDirty(false)
  }

  return (
    <Card>
      <CardHeader
        title={t('globalPolicies.cacheTypePolicy.title')}
        description={t('globalPolicies.cacheTypePolicy.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.cache_type_policy}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-col gap-4">
        {policy === null ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed border-line bg-recessed/50 px-4 py-4">
            <p className="text-xs text-fg-subtle">
              {t('globalPolicies.cacheTypePolicy.unconfigured')}
            </p>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canWrite}
              onClick={() => {
                setPolicy(DEFAULT_CACHE_TYPE_POLICY)
                setDirty(true)
              }}
            >
              {t('globalPolicies.cacheTypePolicy.initDefaults')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {POLICY_CATEGORIES.map((key) => {
              const cat = policy[key]
              return (
                <div
                  key={key}
                  className="grid grid-cols-1 gap-3 rounded-md border border-line bg-recessed/40 p-3 sm:grid-cols-12 sm:items-end"
                >
                  <div className="sm:col-span-3">
                    <Switch
                      checked={cat.enabled}
                      disabled={!canWrite}
                      onCheckedChange={(enabled) => updateCat(key, { enabled })}
                      label={t(`pages.caching.policyCat.${key}`, {
                        defaultValue: key,
                      })}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      type="number"
                      min={0}
                      max={30 * 86400}
                      label={t('globalPolicies.cacheTypePolicy.edgeTtl')}
                      value={String(cat.edge_ttl_seconds)}
                      disabled={!canWrite || !cat.enabled}
                      onChange={(e) =>
                        updateCat(key, {
                          edge_ttl_seconds: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      type="number"
                      min={0}
                      max={30 * 86400}
                      label={t('globalPolicies.cacheTypePolicy.browserTtl')}
                      value={String(cat.browser_ttl_seconds)}
                      disabled={!canWrite || !cat.enabled}
                      onChange={(e) =>
                        updateCat(key, {
                          browser_ttl_seconds: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <Input
                      label={t('globalPolicies.cacheTypePolicy.extensions')}
                      className="pw-mono text-xs"
                      value={cat.extensions.join(', ')}
                      disabled={!canWrite || !cat.enabled}
                      onChange={(e) =>
                        updateCat(key, {
                          extensions: e.target.value
                            .split(/[,\s]+/)
                            .map((s) => s.trim().replace(/^\.+/, '').toLowerCase())
                            .filter(Boolean),
                        })
                      }
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
          {policy !== null ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={!canWrite}
              onClick={() => {
                setPolicy(null)
                setDirty(true)
              }}
            >
              {t('globalPolicies.cacheTypePolicy.clear')}
            </Button>
          ) : (
            <span />
          )}
          <Button
            variant="primary"
            size="sm"
            disabled={!canWrite || !dirty}
            loading={saving}
            onClick={() => void handleSave()}
          >
            {t('common.save')}
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}
