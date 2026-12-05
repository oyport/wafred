import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck, Info } from '@phosphor-icons/react'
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
import { GlobalObservationModeCard } from '@/components/policies/GlobalDefenseCard'
import { InheritanceBadge } from '@/components/policies/InheritanceBadge'
import { globalPoliciesApi, globalPolicyKeys } from '@/api/globalPolicies'
import { aiCrawlApi, aiCrawlKeys } from '@/api/aiCrawl'
import { ipGroupKeys, ipGroupsApi } from '@/api/ipGroups'
import { COMMON_KNOWN_BOTS } from '@/api/bot'
import { CountryPicker } from '@/components/waf/CountryPicker'
import { errorMessage } from '@/api/errors'
import {
  AI_CRAWL_ACTIONS,
  AI_CRAWL_POLICY_ACTIONS,
  BOT_ACTIONS,
  CHALLENGE_LEVELS,
  GEO_ACTIONS,
  GEO_MODES,
  PATH_MATCH_TYPES,
  WAF_CATEGORIES,
  WAF_STACKS,
  type AiBotCatalogEntry,
  type GlobalAiCrawlDefaults,
  type GlobalBotDefaults,
  type GlobalChallengeDefaults,
  type GlobalGeoDefaults,
  type GlobalPoliciesResponse,
  type GlobalWafDefaults,
  type IpGroupResponse,
  type UpdateGlobalPoliciesRequest,
} from '@/api/types'

const SECURITY_NAV = [
  { id: 'observation', labelKey: 'pages.settings.observationMode', adminOnly: true },
  { id: 'waf', labelKey: 'globalPolicies.sections.waf' },
  { id: 'challenge', labelKey: 'globalPolicies.sections.challenge' },
  { id: 'bot', labelKey: 'globalPolicies.sections.bot' },
  { id: 'ai-crawl', labelKey: 'globalPolicies.sections.aiCrawl' },
  { id: 'geo', labelKey: 'globalPolicies.sections.geo' },
]

/**
 * Global Security Baseline (`/policies/security`).
 *
 * Centralizes deployment-wide security defaults (WAF engine & managed rules,
 * CC/PoW challenge, classic Bot protection, AI crawl control, Geo/ASN
 * restrictions) alongside the global observation mode switch. Sites with
 * `inherit_global = true` pick up changes immediately on save.
 */
export function GlobalSecurityPolicyPage() {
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

  const catalogQuery = useQuery({
    queryKey: aiCrawlKeys.catalog(),
    queryFn: () => aiCrawlApi.catalog(),
    staleTime: 10 * 60 * 1000,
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
      SECURITY_NAV.filter((item) => !item.adminOnly || isAdmin).map((item) => ({
        id: item.id,
        label: t(item.labelKey),
      })),
    [t, isAdmin],
  )

  const data = defaultsQuery.data
  const ipGroups = ipGroupsQuery.data?.items ?? []
  const catalog = catalogQuery.data ?? []

  return (
    <div className="animate-slide-up">
      {unsavedDialog}
      <PageHeader
        title={t('globalPolicies.securityTitle')}
        description={t('globalPolicies.securityDescription')}
      />

      <div className="flex max-w-6xl items-start gap-8">
        <QuickNav ariaLabel={t('globalPolicies.quickNav')} items={navItems} />
        <div className="flex min-w-0 max-w-4xl flex-1 flex-col gap-4">
          {isAdmin && (
            <section id="observation" className="scroll-mt-6">
              <GlobalObservationModeCard canWrite={canWrite} />
            </section>
          )}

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
              <section id="waf" className="scroll-mt-6">
                <GlobalWafCard
                  data={data}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(waf) => save.mutateAsync({ waf })}
                />
              </section>
              <section id="challenge" className="scroll-mt-6">
                <GlobalChallengeCard
                  data={data}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(challenge) => save.mutateAsync({ challenge })}
                />
              </section>
              <section id="bot" className="scroll-mt-6">
                <GlobalBotCard
                  data={data}
                  ipGroups={ipGroups}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(bot) => save.mutateAsync({ bot })}
                />
              </section>
              <section id="ai-crawl" className="scroll-mt-6">
                <GlobalAiCrawlCard
                  data={data}
                  catalog={catalog}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(ai_crawl) => save.mutateAsync({ ai_crawl })}
                />
              </section>
              <section id="geo" className="scroll-mt-6">
                <GlobalGeoCard
                  data={data}
                  canWrite={canWrite}
                  saving={save.isPending}
                  onSave={(geo) => save.mutateAsync({ geo })}
                />
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/* ── Global WAF defaults ────────────────────────────────────────────── */

function GlobalWafCard({
  data,
  canWrite,
  saving,
  onSave,
}: {
  data: GlobalPoliciesResponse
  canWrite: boolean
  saving: boolean
  onSave: (waf: GlobalWafDefaults) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<GlobalWafDefaults>(data.waf)
  const [rulesText, setRulesText] = useState(data.waf.monitor_managed_rules.join('\n'))
  const [dirty, setDirty] = useState(false)
  const [lastSynced, setLastSynced] = useState(data.waf)

  if (data.waf !== lastSynced) {
    setLastSynced(data.waf)
    setDraft(data.waf)
    setRulesText(data.waf.monitor_managed_rules.join('\n'))
    setDirty(false)
  }

  useRegisterUnsaved(dirty)

  const patch = (next: Partial<GlobalWafDefaults>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setDirty(true)
  }

  const handleSave = async () => {
    const monitor_managed_rules = rulesText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean)
    await onSave({ ...draft, monitor_managed_rules })
    setDirty(false)
  }

  return (
    <Card>
      <CardHeader
        title={t('globalPolicies.waf.title')}
        description={t('globalPolicies.waf.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.waf}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-col gap-5">
        <Switch
          checked={draft.waf_enabled}
          disabled={!canWrite}
          onCheckedChange={(waf_enabled) => patch({ waf_enabled })}
          label={t('globalPolicies.waf.enabled')}
          description={t('globalPolicies.waf.enabledHint')}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Select
            label={t('globalPolicies.waf.mode')}
            value={draft.mode}
            disabled={!canWrite}
            options={[
              { value: 'off', label: t('pages.waf.mode_off') },
              { value: 'monitor', label: t('pages.waf.mode_monitor') },
              { value: 'block', label: t('pages.waf.mode_block') },
            ]}
            onChange={(e) => patch({ mode: e.target.value })}
          />
          <Select
            label={t('globalPolicies.waf.paranoiaLevel')}
            value={String(draft.paranoia_level)}
            disabled={!canWrite}
            options={[1, 2, 3, 4].map((pl) => ({
              value: String(pl),
              label: `PL${pl}`,
            }))}
            onChange={(e) => patch({ paranoia_level: Number(e.target.value) })}
          />
          <Input
            type="number"
            min={1}
            max={30}
            label={t('globalPolicies.waf.bodyTimeout')}
            value={String(draft.body_stage_timeout_secs)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ body_stage_timeout_secs: Number(e.target.value) || 30 })
            }
          />
        </div>

        <Switch
          checked={draft.advanced_mode}
          disabled={!canWrite}
          onCheckedChange={(advanced_mode) => patch({ advanced_mode })}
          label={t('globalPolicies.waf.advancedMode')}
          description={t('globalPolicies.waf.advancedModeHint')}
        />

        <PillMultiSelect
          label={t('globalPolicies.waf.monitorCategories')}
          hint={t('globalPolicies.waf.monitorCategoriesHint')}
          disabled={!canWrite}
          options={WAF_CATEGORIES.map((c) => ({ value: c, label: c.toUpperCase() }))}
          value={draft.monitor_categories}
          onChange={(monitor_categories) => patch({ monitor_categories })}
        />

        <PillMultiSelect
          label={t('globalPolicies.waf.monitorStacks')}
          hint={t('globalPolicies.waf.monitorStacksHint')}
          disabled={!canWrite}
          options={WAF_STACKS.map((s) => ({ value: s, label: s.toUpperCase() }))}
          value={draft.monitor_stacks}
          onChange={(monitor_stacks) => patch({ monitor_stacks })}
        />

        <Textarea
          label={t('globalPolicies.waf.monitorManagedRules')}
          hint={t('globalPolicies.waf.monitorManagedRulesHint')}
          mono
          rows={2}
          disabled={!canWrite}
          value={rulesText}
          placeholder="WAFRED-SQLI-001"
          onChange={(e) => {
            setRulesText(e.target.value)
            setDirty(true)
          }}
        />

        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          <Button
            variant="primary"
            size="sm"
            disabled={!canWrite || !dirty}
            loading={saving}
            icon={<ShieldCheck weight="duotone" className="h-4 w-4" />}
            onClick={() => void handleSave()}
          >
            {t('common.save')}
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}

/* ── Global CC / PoW Challenge defaults ─────────────────────────────── */

function GlobalChallengeCard({
  data,
  canWrite,
  saving,
  onSave,
}: {
  data: GlobalPoliciesResponse
  canWrite: boolean
  saving: boolean
  onSave: (challenge: GlobalChallengeDefaults) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<GlobalChallengeDefaults>(data.challenge)
  const [exemptText, setExemptText] = useState(data.challenge.exempt_paths.join('\n'))
  const [dirty, setDirty] = useState(false)
  const [lastSynced, setLastSynced] = useState(data.challenge)

  if (data.challenge !== lastSynced) {
    setLastSynced(data.challenge)
    setDraft(data.challenge)
    setExemptText(data.challenge.exempt_paths.join('\n'))
    setDirty(false)
  }

  useRegisterUnsaved(dirty)

  const patch = (next: Partial<GlobalChallengeDefaults>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setDirty(true)
  }

  const handleSave = async () => {
    const exempt_paths = exemptText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    await onSave({ ...draft, exempt_paths })
    setDirty(false)
  }

  return (
    <Card>
      <CardHeader
        title={t('globalPolicies.challenge.title')}
        description={t('globalPolicies.challenge.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.challenge}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-col gap-5">
        <p className="flex items-start gap-2 rounded-md border border-line bg-recessed px-3 py-2 text-xs text-fg-subtle">
          <Info weight="duotone" className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
          {t('globalPolicies.challenge.underAttackNote')}
        </p>

        <Switch
          checked={draft.enabled}
          disabled={!canWrite}
          onCheckedChange={(enabled) => patch({ enabled })}
          label={t('globalPolicies.challenge.enabled')}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Select
            label={t('globalPolicies.challenge.defaultLevel')}
            value={draft.default_level}
            disabled={!canWrite}
            options={CHALLENGE_LEVELS.map((lvl) => ({
              value: lvl,
              label: t(`challengeLevels.${lvl}`, { defaultValue: lvl }),
            }))}
            onChange={(e) => patch({ default_level: e.target.value })}
          />
          <Input
            type="number"
            min={60}
            max={86400}
            label={t('globalPolicies.challenge.clearanceSecs')}
            value={String(draft.clearance_duration_secs)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ clearance_duration_secs: Number(e.target.value) || 1800 })
            }
          />
          <Input
            type="number"
            min={1}
            max={10000000}
            label={t('globalPolicies.challenge.rateThreshold')}
            value={String(draft.rate_threshold)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ rate_threshold: Number(e.target.value) || 100 })
            }
          />
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Input
            type="number"
            min={1}
            max={32}
            label={t('globalPolicies.challenge.baseDifficulty')}
            value={String(draft.base_difficulty)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ base_difficulty: Number(e.target.value) || 20 })
            }
          />
          <Input
            type="number"
            min={1}
            max={32}
            label={t('globalPolicies.challenge.maxDifficulty')}
            value={String(draft.max_difficulty)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ max_difficulty: Number(e.target.value) || 24 })
            }
          />
          <Input
            type="number"
            min={1}
            max={100000}
            label={t('globalPolicies.challenge.issueLimit')}
            value={String(draft.issue_limit_per_min)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ issue_limit_per_min: Number(e.target.value) || 120 })
            }
          />
          <Input
            type="number"
            min={1}
            max={100000}
            label={t('globalPolicies.challenge.verifyLimit')}
            value={String(draft.verify_limit_per_min)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ verify_limit_per_min: Number(e.target.value) || 300 })
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Switch
            checked={draft.browser_integrity_check}
            disabled={!canWrite}
            onCheckedChange={(browser_integrity_check) =>
              patch({ browser_integrity_check })
            }
            label={t('globalPolicies.challenge.browserIntegrity')}
          />
          <Switch
            checked={draft.tls_fingerprint_check}
            disabled={!canWrite}
            onCheckedChange={(tls_fingerprint_check) =>
              patch({ tls_fingerprint_check })
            }
            label={t('globalPolicies.challenge.tlsFingerprint')}
          />
        </div>

        <Textarea
          label={t('globalPolicies.challenge.exemptPaths')}
          hint={t('globalPolicies.challenge.exemptPathsHint')}
          mono
          rows={3}
          disabled={!canWrite}
          value={exemptText}
          placeholder={'/api/health\n/webhooks/'}
          onChange={(e) => {
            setExemptText(e.target.value)
            setDirty(true)
          }}
        />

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

/* ── Global Classic Bot defaults ────────────────────────────────────── */

function GlobalBotCard({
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
  onSave: (bot: GlobalBotDefaults) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<GlobalBotDefaults>(data.bot)
  const [whitelistText, setWhitelistText] = useState(
    data.bot.known_bots_whitelist.join('\n'),
  )
  const [dirty, setDirty] = useState(false)
  const [lastSynced, setLastSynced] = useState(data.bot)

  if (data.bot !== lastSynced) {
    setLastSynced(data.bot)
    setDraft(data.bot)
    setWhitelistText(data.bot.known_bots_whitelist.join('\n'))
    setDirty(false)
  }

  useRegisterUnsaved(dirty)

  const patch = (next: Partial<GlobalBotDefaults>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setDirty(true)
  }

  const addBotToken = (bot: string) => {
    const lines = whitelistText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    if (!lines.includes(bot)) {
      setWhitelistText([...lines, bot].join('\n'))
      setDirty(true)
    }
  }

  const handleSave = async () => {
    const known_bots_whitelist = whitelistText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    await onSave({ ...draft, known_bots_whitelist })
    setDirty(false)
  }

  return (
    <Card>
      <CardHeader
        title={t('globalPolicies.bot.title')}
        description={t('globalPolicies.bot.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.bot}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Switch
            checked={draft.enabled}
            disabled={!canWrite}
            onCheckedChange={(enabled) => patch({ enabled })}
            label={t('globalPolicies.bot.enabled')}
          />
          <Switch
            checked={draft.ua_analysis}
            disabled={!canWrite}
            onCheckedChange={(ua_analysis) => patch({ ua_analysis })}
            label={t('globalPolicies.bot.uaAnalysis')}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t('globalPolicies.bot.action')}
            value={draft.action}
            disabled={!canWrite}
            options={BOT_ACTIONS.map((a) => ({
              value: a,
              label: t(`actions.${a}`, { defaultValue: a }),
            }))}
            onChange={(e) => patch({ action: e.target.value })}
          />
          <Select
            label={t('globalPolicies.bot.verifiedIpGroup')}
            value={draft.verified_ip_group_id ?? ''}
            disabled={!canWrite || !draft.ip_verification_enabled}
            options={[
              { value: '', label: t('globalPolicies.none') },
              ...ipGroups.map((g) => ({ value: g.id, label: g.name })),
            ]}
            onChange={(e) =>
              patch({ verified_ip_group_id: e.target.value || null })
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Switch
            checked={draft.ip_verification_enabled}
            disabled={!canWrite}
            onCheckedChange={(ip_verification_enabled) =>
              patch({ ip_verification_enabled })
            }
            label={t('globalPolicies.bot.ipVerification')}
          />
          <Switch
            checked={draft.dns_verification_enabled}
            disabled={!canWrite}
            onCheckedChange={(dns_verification_enabled) =>
              patch({ dns_verification_enabled })
            }
            label={t('globalPolicies.bot.dnsVerification')}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Textarea
            label={t('globalPolicies.bot.whitelist')}
            hint={t('globalPolicies.bot.whitelistHint')}
            mono
            rows={3}
            disabled={!canWrite}
            value={whitelistText}
            placeholder={'Googlebot\nbingbot'}
            onChange={(e) => {
              setWhitelistText(e.target.value)
              setDirty(true)
            }}
          />
          <div className="flex flex-wrap gap-1.5">
            {COMMON_KNOWN_BOTS.map((bot) => (
              <Button
                key={bot}
                size="sm"
                variant="ghost"
                disabled={!canWrite}
                onClick={() => addBotToken(bot)}
              >
                + {bot}
              </Button>
            ))}
          </div>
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

/* ── Global AI Crawl Control defaults ───────────────────────────────── */

function GlobalAiCrawlCard({
  data,
  catalog,
  canWrite,
  saving,
  onSave,
}: {
  data: GlobalPoliciesResponse
  catalog: AiBotCatalogEntry[]
  canWrite: boolean
  saving: boolean
  onSave: (aiCrawl: GlobalAiCrawlDefaults) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<GlobalAiCrawlDefaults>(data.ai_crawl)
  const [dirty, setDirty] = useState(false)
  const [lastSynced, setLastSynced] = useState(data.ai_crawl)

  if (data.ai_crawl !== lastSynced) {
    setLastSynced(data.ai_crawl)
    setDraft(data.ai_crawl)
    setDirty(false)
  }

  useRegisterUnsaved(dirty)

  const patch = (next: Partial<GlobalAiCrawlDefaults>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setDirty(true)
  }

  const policyMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of draft.policies) map.set(p.bot_id, p.action)
    return map
  }, [draft.policies])

  const setBotPolicy = (botId: string, action: string) => {
    const rest = draft.policies.filter((p) => p.bot_id !== botId)
    const next = action === 'inherit' ? rest : [...rest, { bot_id: botId, action }]
    patch({ policies: next })
  }

  const handleSave = async () => {
    await onSave(draft)
    setDirty(false)
  }

  return (
    <Card>
      <CardHeader
        title={t('globalPolicies.aiCrawl.title')}
        description={t('globalPolicies.aiCrawl.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.ai_crawl}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-col gap-5">
        <Switch
          checked={draft.enabled}
          disabled={!canWrite}
          onCheckedChange={(enabled) => patch({ enabled })}
          label={t('globalPolicies.aiCrawl.enabled')}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t('globalPolicies.aiCrawl.defaultAction')}
            value={draft.default_action}
            disabled={!canWrite}
            options={AI_CRAWL_ACTIONS.map((a) => ({
              value: a,
              label: t(`pages.bots.aiCrawl.action.${a}`, { defaultValue: a }),
            }))}
            onChange={(e) => patch({ default_action: e.target.value })}
          />
          <Input
            type="number"
            min={0}
            max={86400}
            label={t('globalPolicies.aiCrawl.cacheMaxAge')}
            value={String(draft.cache_max_age)}
            disabled={!canWrite}
            onChange={(e) =>
              patch({ cache_max_age: Math.max(0, Number(e.target.value) || 0) })
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Switch
            checked={draft.content_signal_search}
            disabled={!canWrite}
            onCheckedChange={(content_signal_search) =>
              patch({ content_signal_search })
            }
            label={t('globalPolicies.aiCrawl.signalSearch')}
          />
          <Switch
            checked={draft.content_signal_ai_train}
            disabled={!canWrite}
            onCheckedChange={(content_signal_ai_train) =>
              patch({ content_signal_ai_train })
            }
            label={t('globalPolicies.aiCrawl.signalTrain')}
          />
          <Switch
            checked={draft.content_signal_ai_input}
            disabled={!canWrite}
            onCheckedChange={(content_signal_ai_input) =>
              patch({ content_signal_ai_input })
            }
            label={t('globalPolicies.aiCrawl.signalInput')}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <Select
            label={t('globalPolicies.aiCrawl.robotsMode')}
            value={draft.robots_mode}
            disabled={!canWrite}
            options={[
              { value: 'off', label: t('common.disabled') },
              { value: 'generate', label: t('globalPolicies.aiCrawl.generate') },
            ]}
            onChange={(e) => patch({ robots_mode: e.target.value })}
          />
          <Select
            label={t('globalPolicies.aiCrawl.llmsMode')}
            value={draft.llms_mode}
            disabled={!canWrite}
            options={[
              { value: 'off', label: t('common.disabled') },
              { value: 'generate', label: t('globalPolicies.aiCrawl.generate') },
            ]}
            onChange={(e) => patch({ llms_mode: e.target.value })}
          />
        </div>

        {draft.llms_mode === 'generate' && (
          <Switch
            checked={draft.llms_include_routes}
            disabled={!canWrite}
            onCheckedChange={(llms_include_routes) =>
              patch({ llms_include_routes })
            }
            label={t('globalPolicies.aiCrawl.llmsIncludeRoutes')}
          />
        )}

        {catalog.length > 0 && (
          <div className="border-t border-line pt-4">
            <p className="mb-2 text-[13px] font-medium text-fg">
              {t('globalPolicies.aiCrawl.familyPolicies')}
            </p>
            <div className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto rounded-md border border-line bg-recessed/40 p-3 sm:grid-cols-2">
              {catalog.map((bot) => (
                <div
                  key={bot.id}
                  className="flex items-center justify-between gap-2 rounded border border-line/60 bg-elevated px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-fg">{bot.name}</p>
                    <p className="truncate text-[11px] text-fg-subtle">{bot.operator}</p>
                  </div>
                  <select
                    aria-label={bot.name}
                    disabled={!canWrite}
                    value={policyMap.get(bot.id) ?? 'inherit'}
                    onChange={(e) => setBotPolicy(bot.id, e.target.value)}
                    className="rounded border border-line bg-recessed px-2 py-1 text-xs text-fg focus:border-focus focus:outline-none disabled:opacity-60"
                  >
                    {AI_CRAWL_POLICY_ACTIONS.map((a) => (
                      <option key={a} value={a}>
                        {a === 'inherit'
                          ? t('globalPolicies.aiCrawl.followDefault')
                          : t(`pages.bots.aiCrawl.action.${a}`, { defaultValue: a })}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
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

/* ── Global Geo & ASN defaults ──────────────────────────────────────── */

function GlobalGeoCard({
  data,
  canWrite,
  saving,
  onSave,
}: {
  data: GlobalPoliciesResponse
  canWrite: boolean
  saving: boolean
  onSave: (geo: GlobalGeoDefaults) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<GlobalGeoDefaults>(data.geo)
  const [asnsText, setAsnsText] = useState(data.geo.blocked_asns.join('\n'))
  const [exemptText, setExemptText] = useState(
    (data.geo.exempt_ips ?? []).join('\n'),
  )
  const [dirty, setDirty] = useState(false)
  const [lastSynced, setLastSynced] = useState(data.geo)

  if (data.geo !== lastSynced) {
    setLastSynced(data.geo)
    setDraft(data.geo)
    setAsnsText(data.geo.blocked_asns.join('\n'))
    setExemptText((data.geo.exempt_ips ?? []).join('\n'))
    setDirty(false)
  }

  useRegisterUnsaved(dirty)

  const patch = (next: Partial<GlobalGeoDefaults>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setDirty(true)
  }

  const handleSave = async () => {
    const blocked_asns = asnsText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean)
    const exempt_ips = exemptText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean)
    await onSave({ ...draft, blocked_asns, exempt_ips })
    setDirty(false)
  }

  return (
    <Card>
      <CardHeader
        title={t('globalPolicies.geo.title')}
        description={t('globalPolicies.geo.description')}
        action={
          <InheritanceBadge
            inheriting={data.inheritance_stats.geo}
            total={data.inheritance_stats.total_sites}
          />
        }
      />
      <CardBody className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Switch
            checked={draft.enabled}
            disabled={!canWrite}
            onCheckedChange={(enabled) => patch({ enabled })}
            label={t('globalPolicies.geo.enabled')}
          />
          <Switch
            checked={draft.block_unknown}
            disabled={!canWrite}
            onCheckedChange={(block_unknown) => patch({ block_unknown })}
            label={t('globalPolicies.geo.blockUnknown')}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t('globalPolicies.geo.mode')}
            value={draft.mode}
            disabled={!canWrite}
            options={GEO_MODES.map((m) => ({
              value: m,
              label: t(`geoModes.${m}`, { defaultValue: m }),
            }))}
            onChange={(e) => patch({ mode: e.target.value })}
          />
          <Select
            label={t('globalPolicies.geo.action')}
            value={draft.action}
            disabled={!canWrite}
            options={GEO_ACTIONS.map((a) => ({
              value: a,
              label:
                a === 'js_challenge'
                  ? t('challengeLevels.non_interactive')
                  : t(`actions.${a}`, { defaultValue: a }),
            }))}
            onChange={(e) => patch({ action: e.target.value })}
          />
          <Input
            label={t('globalPolicies.geo.path')}
            value={draft.path}
            placeholder="/"
            disabled={!canWrite}
            onChange={(e) => patch({ path: e.target.value })}
          />
          <Select
            label={t('globalPolicies.geo.matchType')}
            value={draft.match_type}
            disabled={!canWrite}
            options={PATH_MATCH_TYPES.map((mt) => ({
              value: mt,
              label: t(`pages.pathExceptions.match_${mt}`, { defaultValue: mt }),
            }))}
            onChange={(e) => patch({ match_type: e.target.value })}
          />
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium text-fg">
            {t('globalPolicies.geo.countries')}
          </p>
          <CountryPicker
            disabled={!canWrite}
            selected={draft.countries}
            onChange={(countries) => patch({ countries })}
          />
        </div>

        <Textarea
          label={t('globalPolicies.geo.blockedAsns')}
          hint={t('globalPolicies.geo.blockedAsnsHint')}
          mono
          rows={2}
          disabled={!canWrite}
          value={asnsText}
          placeholder={'AS13335\nAS15169'}
          onChange={(e) => {
            setAsnsText(e.target.value)
            setDirty(true)
          }}
        />

        <Textarea
          label={t('globalPolicies.geo.exemptIps')}
          hint={t('globalPolicies.geo.exemptIpsHint')}
          mono
          rows={3}
          disabled={!canWrite}
          value={exemptText}
          placeholder={'203.0.113.10\n198.51.100.0/24'}
          onChange={(e) => {
            setExemptText(e.target.value)
            setDirty(true)
          }}
        />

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
