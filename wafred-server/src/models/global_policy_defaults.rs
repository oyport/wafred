//! `global_policy_defaults` — single-row deployment-wide default policies
//! that sites can opt into inheriting instead of duplicating per-site settings.

use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::ai_crawl::AiBotPolicyView;
use crate::api::cache::CacheTypePolicy;

/// Global default WAF engine & managed-rules posture.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GlobalWafDefaults {
    #[serde(default = "default_true")]
    pub waf_enabled: bool,
    #[serde(default = "default_waf_mode")]
    pub mode: String,
    #[serde(default = "default_paranoia")]
    pub paranoia_level: i32,
    #[serde(default)]
    pub advanced_mode: bool,
    #[serde(default)]
    pub monitor_categories: Vec<String>,
    #[serde(default)]
    pub monitor_stacks: Vec<String>,
    #[serde(default)]
    pub monitor_managed_rules: Vec<String>,
    #[serde(default = "default_body_timeout")]
    pub body_stage_timeout_secs: i32,
}

impl Default for GlobalWafDefaults {
    fn default() -> Self {
        Self {
            waf_enabled: true,
            mode: "monitor".to_string(),
            paranoia_level: 2,
            advanced_mode: false,
            monitor_categories: Vec::new(),
            monitor_stacks: Vec::new(),
            monitor_managed_rules: Vec::new(),
            body_stage_timeout_secs: 30,
        }
    }
}

/// Global default CC / Proof-of-Work challenge parameters.
///
/// `under_attack_mode` is intentionally omitted: it is an emergency switch
/// owned strictly by each individual site.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GlobalChallengeDefaults {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_challenge_level")]
    pub default_level: String,
    #[serde(default = "default_clearance_secs")]
    pub clearance_duration_secs: i32,
    #[serde(default = "default_rate_threshold")]
    pub rate_threshold: i32,
    #[serde(default)]
    pub exempt_paths: Vec<String>,
    #[serde(default = "default_true")]
    pub browser_integrity_check: bool,
    #[serde(default)]
    pub tls_fingerprint_check: bool,
    #[serde(default = "default_base_difficulty")]
    pub base_difficulty: i32,
    #[serde(default = "default_max_difficulty")]
    pub max_difficulty: i32,
    #[serde(default = "default_issue_limit")]
    pub issue_limit_per_min: i32,
    #[serde(default = "default_verify_limit")]
    pub verify_limit_per_min: i32,
}

impl Default for GlobalChallengeDefaults {
    fn default() -> Self {
        Self {
            enabled: false,
            default_level: "non_interactive".to_string(),
            clearance_duration_secs: 1800,
            rate_threshold: 100,
            exempt_paths: Vec::new(),
            browser_integrity_check: true,
            tls_fingerprint_check: false,
            base_difficulty: 20,
            max_difficulty: 24,
            issue_limit_per_min: 120,
            verify_limit_per_min: 300,
        }
    }
}

/// Global default classic bot protection settings.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GlobalBotDefaults {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub ua_analysis: bool,
    #[serde(default = "default_bot_action")]
    pub action: String,
    #[serde(default)]
    pub known_bots_whitelist: Vec<String>,
    #[serde(default)]
    pub verified_ip_group_id: Option<Uuid>,
    #[serde(default)]
    pub ip_verification_enabled: bool,
    #[serde(default)]
    pub dns_verification_enabled: bool,
}

impl Default for GlobalBotDefaults {
    fn default() -> Self {
        Self {
            enabled: false,
            ua_analysis: true,
            action: "challenge".to_string(),
            known_bots_whitelist: Vec::new(),
            verified_ip_group_id: None,
            ip_verification_enabled: false,
            dns_verification_enabled: false,
        }
    }
}

/// Global default AI crawler control settings & per-family policy overrides.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GlobalAiCrawlDefaults {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_waf_mode")]
    pub default_action: String,
    #[serde(default = "default_off")]
    pub robots_mode: String,
    #[serde(default)]
    pub robots_body: String,
    #[serde(default = "default_off")]
    pub llms_mode: String,
    #[serde(default)]
    pub llms_body: String,
    #[serde(default = "default_true")]
    pub llms_include_routes: bool,
    #[serde(default = "default_ai_cache_age")]
    pub cache_max_age: i32,
    #[serde(default = "default_true")]
    pub content_signal_search: bool,
    #[serde(default)]
    pub content_signal_ai_train: bool,
    #[serde(default)]
    pub content_signal_ai_input: bool,
    #[serde(default)]
    pub policies: Vec<AiBotPolicyView>,
}

impl Default for GlobalAiCrawlDefaults {
    fn default() -> Self {
        Self {
            enabled: false,
            default_action: "monitor".to_string(),
            robots_mode: "off".to_string(),
            robots_body: String::new(),
            llms_mode: "off".to_string(),
            llms_body: String::new(),
            llms_include_routes: true,
            cache_max_age: 3600,
            content_signal_search: true,
            content_signal_ai_train: false,
            content_signal_ai_input: false,
            policies: Vec::new(),
        }
    }
}

/// Global default Geo / ASN access control settings.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GlobalGeoDefaults {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_geo_mode")]
    pub mode: String,
    #[serde(default)]
    pub countries: Vec<String>,
    #[serde(default)]
    pub blocked_asns: Vec<String>,
    #[serde(default)]
    pub block_unknown: bool,
    #[serde(default = "default_block")]
    pub action: String,
    #[serde(default)]
    pub path: String,
    #[serde(default = "default_prefix")]
    pub match_type: String,
    /// IPs / CIDRs that bypass the geo + ASN restriction (server fleets,
    /// office egress, monitors) while the country policy stays in force.
    #[serde(default)]
    pub exempt_ips: Vec<String>,
}

impl Default for GlobalGeoDefaults {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: "block_list".to_string(),
            countries: Vec::new(),
            blocked_asns: Vec::new(),
            block_unknown: false,
            action: "block".to_string(),
            path: String::new(),
            match_type: "prefix".to_string(),
            exempt_ips: Vec::new(),
        }
    }
}

/// Global default trusted-proxy / CDN header resolution settings.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GlobalProxyTrustDefaults {
    #[serde(default)]
    pub trust_proxy_headers: bool,
    #[serde(default = "default_trusted_header")]
    pub trusted_header: String,
    #[serde(default = "default_true")]
    pub trust_last_hop: bool,
    #[serde(default)]
    pub trusted_proxy_ranges: Vec<String>,
    #[serde(default)]
    pub trusted_proxy_group_ids: Vec<Uuid>,
}

impl Default for GlobalProxyTrustDefaults {
    fn default() -> Self {
        Self {
            trust_proxy_headers: false,
            trusted_header: "x-forwarded-for".to_string(),
            trust_last_hop: true,
            trusted_proxy_ranges: Vec::new(),
            trusted_proxy_group_ids: Vec::new(),
        }
    }
}

/// Global default TLS protocol, HSTS, HTTPS redirect, and HTTP/1.1 & HTTP/2
/// baseline settings.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GlobalTlsDefaults {
    #[serde(default = "default_min_tls")]
    pub min_tls_version: String,
    #[serde(default)]
    pub max_tls_version: Option<String>,
    #[serde(default)]
    pub hsts_enabled: bool,
    #[serde(default)]
    pub hsts_max_age: i32,
    #[serde(default)]
    pub always_use_https: bool,
    #[serde(default = "default_true")]
    pub http1_enabled: bool,
    #[serde(default = "default_true")]
    pub http2_enabled: bool,
}

impl Default for GlobalTlsDefaults {
    fn default() -> Self {
        Self {
            min_tls_version: "1.2".to_string(),
            max_tls_version: None,
            hsts_enabled: false,
            hsts_max_age: 0,
            always_use_https: false,
            http1_enabled: true,
            http2_enabled: true,
        }
    }
}

fn default_true() -> bool {
    true
}
fn default_waf_mode() -> String {
    "monitor".to_string()
}
fn default_paranoia() -> i32 {
    2
}
fn default_body_timeout() -> i32 {
    30
}
fn default_challenge_level() -> String {
    "non_interactive".to_string()
}
fn default_clearance_secs() -> i32 {
    1800
}
fn default_rate_threshold() -> i32 {
    100
}
fn default_base_difficulty() -> i32 {
    20
}
fn default_max_difficulty() -> i32 {
    24
}
fn default_issue_limit() -> i32 {
    120
}
fn default_verify_limit() -> i32 {
    300
}
fn default_bot_action() -> String {
    "challenge".to_string()
}
fn default_off() -> String {
    "off".to_string()
}
fn default_ai_cache_age() -> i32 {
    3600
}
fn default_geo_mode() -> String {
    "block_list".to_string()
}
fn default_block() -> String {
    "block".to_string()
}
fn default_prefix() -> String {
    "prefix".to_string()
}
fn default_trusted_header() -> String {
    "x-forwarded-for".to_string()
}
fn default_min_tls() -> String {
    "1.2".to_string()
}

#[derive(
    Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize,
)]
#[sea_orm(table_name = "global_policy_defaults")]
pub struct Model {
    /// Always `1`: singleton deployment-wide row.
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: i32,
    #[sea_orm(column_type = "JsonBinary")]
    pub waf_defaults: Json,
    #[sea_orm(column_type = "JsonBinary")]
    pub challenge_defaults: Json,
    #[sea_orm(column_type = "JsonBinary")]
    pub bot_defaults: Json,
    #[sea_orm(column_type = "JsonBinary")]
    pub ai_crawl_defaults: Json,
    #[sea_orm(column_type = "JsonBinary")]
    pub geo_defaults: Json,
    #[sea_orm(column_type = "JsonBinary")]
    pub proxy_trust_defaults: Json,
    pub downstream_timeout_secs: i32,
    #[sea_orm(column_type = "JsonBinary")]
    pub tls_defaults: Json,
    #[sea_orm(column_type = "JsonBinary")]
    pub cache_type_policy: Option<Json>,
    pub updated_at: DateTimeUtc,
}

impl Model {
    pub fn parsed_waf(&self) -> GlobalWafDefaults {
        serde_json::from_value(self.waf_defaults.clone()).unwrap_or_default()
    }

    pub fn parsed_challenge(&self) -> GlobalChallengeDefaults {
        serde_json::from_value(self.challenge_defaults.clone())
            .unwrap_or_default()
    }

    pub fn parsed_bot(&self) -> GlobalBotDefaults {
        serde_json::from_value(self.bot_defaults.clone()).unwrap_or_default()
    }

    pub fn parsed_ai_crawl(&self) -> GlobalAiCrawlDefaults {
        serde_json::from_value(self.ai_crawl_defaults.clone())
            .unwrap_or_default()
    }

    pub fn parsed_geo(&self) -> GlobalGeoDefaults {
        serde_json::from_value(self.geo_defaults.clone()).unwrap_or_default()
    }

    pub fn parsed_proxy_trust(&self) -> GlobalProxyTrustDefaults {
        serde_json::from_value(self.proxy_trust_defaults.clone())
            .unwrap_or_default()
    }

    pub fn parsed_tls(&self) -> GlobalTlsDefaults {
        serde_json::from_value(self.tls_defaults.clone()).unwrap_or_default()
    }

    pub fn parsed_cache_type_policy(&self) -> Option<CacheTypePolicy> {
        self.cache_type_policy
            .as_ref()
            .and_then(|v| serde_json::from_value(v.clone()).ok())
    }
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
