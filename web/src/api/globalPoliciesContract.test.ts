import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ALL_GLOBAL_POLICY_SECTIONS } from '@/api/types'

const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8')

describe('global policy defaults & inheritance contract', () => {
  it('exposes all 11 batch-inheritable policy sections', () => {
    expect(ALL_GLOBAL_POLICY_SECTIONS).toEqual([
      'waf',
      'challenge',
      'bot',
      'ai_crawl',
      'geo',
      'proxy_trust',
      'downstream_timeout',
      'tls',
      'cache_type_policy',
      'failover',
      'origin_verify_cert',
    ])
  })

  it('wires /policies/security and /policies/delivery in router, sidebar, and command palette', () => {
    const router = src('router/index.tsx')
    expect(router).toContain("path: 'policies/security'")
    expect(router).toContain("path: 'policies/delivery'")

    const sidebar = src('components/ui/Sidebar.tsx')
    expect(sidebar).toContain("to: '/policies/security'")
    expect(sidebar).toContain("to: '/policies/delivery'")

    const palette = src('components/CommandPalette.tsx')
    expect(palette).toContain("to: '/policies/security'")
    expect(palette).toContain("to: '/policies/delivery'")
  })

  it('wires PolicySourceBar into every inheritable site panel', () => {
    const panels = [
      'pages/sites/ProtectionPage.tsx',
      'pages/sites/ManagedRulesPanel.tsx',
      'pages/sites/MitigationPanel.tsx',
      'pages/sites/BotPage.tsx',
      'pages/sites/GeoPanel.tsx',
      'pages/sites/basic/ProxyTrustCard.tsx',
      'pages/sites/basic/DownstreamTimeoutCard.tsx',
      'pages/sites/SslPage.tsx',
      'pages/sites/CachingPage.tsx',
    ]
    for (const panel of panels) {
      expect(src(panel), panel).toContain('PolicySourceBar')
    }
  })

  it('keeps SettingsPage free of site-facing global policy cards', () => {
    const settings = src('pages/SettingsPage.tsx')
    expect(settings).not.toContain('ObservationModeCard')
    expect(settings).not.toContain('CacheSettingsCard')
    expect(settings).not.toContain('OriginTlsCard')
    expect(settings).not.toContain('ErrorPagesCard')
  })

  it('provides globalPolicies and policySource translations across zh, en, and ja', () => {
    for (const lang of ['zh', 'en', 'ja']) {
      const json = JSON.parse(src(`i18n/locales/${lang}/common.json`)) as Record<
        string,
        unknown
      >
      expect(json.policySource, `${lang} policySource`).toBeDefined()
      expect(json.globalPolicies, `${lang} globalPolicies`).toBeDefined()
    }
  })
})
