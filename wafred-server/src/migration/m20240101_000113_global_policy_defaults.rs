//! Global default policy settings (`global_policy_defaults`) and per-site
//! inheritance flags.
//!
//! Stores deployment-wide defaults for site-level security and delivery
//! settings in a single row (`id = 1`), and adds `inherit_global` (or
//! section-specific `*_inherit_global`) booleans to the per-site tables.
//!
//! Existing rows default to `FALSE` so upgrading never changes live site
//! behaviour. Newly created sites opt in to `TRUE` via `create_site_for_user`,
//! and operators can switch any site between "follow global" and "custom" at
//! any time.

use sea_orm_migration::prelude::*;

#[derive(DeriveMigrationName)]
pub struct Migration;

#[async_trait::async_trait]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        let db = manager.get_connection();

        db.execute_unprepared(
            r#"
            CREATE TABLE IF NOT EXISTS global_policy_defaults (
                id INTEGER PRIMARY KEY,
                waf_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
                challenge_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
                bot_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
                ai_crawl_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
                geo_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
                proxy_trust_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
                downstream_timeout_secs INTEGER NOT NULL DEFAULT 60,
                tls_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
                cache_type_policy JSONB,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            INSERT INTO global_policy_defaults (
                id,
                waf_defaults,
                challenge_defaults,
                bot_defaults,
                ai_crawl_defaults,
                geo_defaults,
                proxy_trust_defaults,
                downstream_timeout_secs,
                tls_defaults,
                cache_type_policy,
                updated_at
            ) VALUES (
                1,
                '{"waf_enabled":true,"mode":"monitor","paranoia_level":2,"advanced_mode":false,"monitor_categories":[],"monitor_stacks":[],"monitor_managed_rules":[],"body_stage_timeout_secs":30}'::jsonb,
                '{"enabled":false,"default_level":"non_interactive","clearance_duration_secs":1800,"rate_threshold":100,"exempt_paths":[],"browser_integrity_check":true,"tls_fingerprint_check":false,"base_difficulty":20,"max_difficulty":24,"issue_limit_per_min":120,"verify_limit_per_min":300}'::jsonb,
                '{"enabled":false,"ua_analysis":true,"action":"challenge","known_bots_whitelist":[],"verified_ip_group_id":null,"ip_verification_enabled":false,"dns_verification_enabled":false}'::jsonb,
                '{"enabled":false,"default_action":"monitor","robots_mode":"off","robots_body":"","llms_mode":"off","llms_body":"","llms_include_routes":true,"cache_max_age":3600,"content_signal_search":true,"content_signal_ai_train":false,"content_signal_ai_input":false,"policies":[]}'::jsonb,
                '{"enabled":false,"mode":"block_list","countries":[],"blocked_asns":[],"block_unknown":false,"action":"block","path":"","match_type":"prefix"}'::jsonb,
                '{"trust_proxy_headers":false,"trusted_header":"x-forwarded-for","trust_last_hop":true,"trusted_proxy_ranges":[],"trusted_proxy_group_ids":[]}'::jsonb,
                60,
                '{"min_tls_version":"1.2","max_tls_version":null,"hsts_enabled":false,"hsts_max_age":0,"always_use_https":false,"http1_enabled":true,"http2_enabled":true}'::jsonb,
                NULL,
                now()
            ) ON CONFLICT (id) DO NOTHING;

            ALTER TABLE sites
                ADD COLUMN IF NOT EXISTS proxy_trust_inherit_global BOOLEAN NOT NULL DEFAULT FALSE,
                ADD COLUMN IF NOT EXISTS downstream_timeout_inherit_global BOOLEAN NOT NULL DEFAULT FALSE,
                ADD COLUMN IF NOT EXISTS cache_type_policy_inherit_global BOOLEAN NOT NULL DEFAULT FALSE;

            ALTER TABLE waf_settings
                ADD COLUMN IF NOT EXISTS inherit_global BOOLEAN NOT NULL DEFAULT FALSE;

            ALTER TABLE challenge_settings
                ADD COLUMN IF NOT EXISTS inherit_global BOOLEAN NOT NULL DEFAULT FALSE;

            ALTER TABLE bot_protection
                ADD COLUMN IF NOT EXISTS inherit_global BOOLEAN NOT NULL DEFAULT FALSE;

            ALTER TABLE site_ai_crawl_settings
                ADD COLUMN IF NOT EXISTS inherit_global BOOLEAN NOT NULL DEFAULT FALSE;

            ALTER TABLE geo_rules
                ADD COLUMN IF NOT EXISTS inherit_global BOOLEAN NOT NULL DEFAULT FALSE;

            ALTER TABLE site_ssl
                ADD COLUMN IF NOT EXISTS tls_policy_inherit_global BOOLEAN NOT NULL DEFAULT FALSE;
            "#,
        )
        .await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        let db = manager.get_connection();
        db.execute_unprepared(
            r#"
            ALTER TABLE site_ssl DROP COLUMN IF EXISTS tls_policy_inherit_global;
            ALTER TABLE geo_rules DROP COLUMN IF EXISTS inherit_global;
            ALTER TABLE site_ai_crawl_settings DROP COLUMN IF EXISTS inherit_global;
            ALTER TABLE bot_protection DROP COLUMN IF EXISTS inherit_global;
            ALTER TABLE challenge_settings DROP COLUMN IF EXISTS inherit_global;
            ALTER TABLE waf_settings DROP COLUMN IF EXISTS inherit_global;
            ALTER TABLE sites
                DROP COLUMN IF EXISTS cache_type_policy_inherit_global,
                DROP COLUMN IF EXISTS downstream_timeout_inherit_global,
                DROP COLUMN IF EXISTS proxy_trust_inherit_global;
            DROP TABLE IF EXISTS global_policy_defaults;
            "#,
        )
        .await?;
        Ok(())
    }
}
