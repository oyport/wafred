//! Deployment-wide default policies (`global_policy_defaults`) and inheritance
//! resolution helpers.
//!
//! Sites may opt into inheriting any supported policy section instead of
//! maintaining a separate per-site copy. Resolution happens inside the control
//! plane (both for REST API views and when compiling gRPC `RuleBundle` /
//! `SiteConfig` payloads), so edge agents receive the final effective values
//! with zero protocol changes.

use axum::extract::State;
use axum::routing::{get, post};
use axum::Json;
use axum::Router;
use chrono::{DateTime, Utc};
use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseConnection, DbErr, EntityTrait,
    PaginatorTrait, QueryFilter, Set,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::ai_crawl::{self, AiBotPolicyView, AiCrawlSettings};
use crate::api::cache::{self, CacheTypePolicy};
use crate::api::challenge::challenge_level;
use crate::api::common::{load_site_write, require_write};
use crate::api::error::ApiError;
use crate::api::state::AppState;
use crate::api::waf_settings::{
    clamp_body_stage_timeout_secs, validate_body_stage_timeout_secs,
    CATEGORIES, STACKS,
};
use crate::auth::AuthUser;
use crate::grpc::{notify_all_config_changed, notify_config_changed};
use crate::models::global_policy_defaults::{
    self, GlobalAiCrawlDefaults, GlobalBotDefaults, GlobalChallengeDefaults,
    GlobalGeoDefaults, GlobalProxyTrustDefaults, GlobalTlsDefaults,
    GlobalWafDefaults,
};
use crate::models::{
    action, bot_protection, challenge_settings, geo_rules, ip_groups, pq_mode,
    site, site_ai_crawl_settings, site_ssl, tls_version, trusted_header,
    waf_settings,
};

/// Primary key of the single global defaults row.
const DEFAULTS_ID: i32 = 1;

/// All supported inheritance section names for batch operations.
pub const ALL_SECTIONS: [&str; 11] = [
    "waf",
    "challenge",
    "bot",
    "ai_crawl",
    "geo",
    "proxy_trust",
    "downstream_timeout",
    "tls",
    "cache_type_policy",
    "failover",
    "origin_verify_cert",
];

/// Routes contributed to `/api/v1`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/policies/defaults", get(show).put(update))
        .route("/policies/apply-inherit", post(apply_inherit))
}

/// Counts of sites currently inheriting each global policy section.
#[derive(Debug, Clone, Default, Serialize)]
pub struct PolicyInheritanceStats {
    pub total_sites: u64,
    pub waf: u64,
    pub challenge: u64,
    pub bot: u64,
    pub ai_crawl: u64,
    pub geo: u64,
    pub proxy_trust: u64,
    pub downstream_timeout: u64,
    pub tls: u64,
    pub cache_type_policy: u64,
    pub failover: u64,
    pub origin_verify_cert: u64,
}

/// Full view returned by `GET/PUT /api/v1/policies/defaults`.
#[derive(Debug, Clone, Serialize)]
pub struct GlobalPoliciesResponse {
    pub waf: GlobalWafDefaults,
    pub challenge: GlobalChallengeDefaults,
    pub bot: GlobalBotDefaults,
    pub ai_crawl: GlobalAiCrawlDefaults,
    pub geo: GlobalGeoDefaults,
    pub proxy_trust: GlobalProxyTrustDefaults,
    pub downstream_timeout_secs: u32,
    pub tls: GlobalTlsDefaults,
    pub cache_type_policy: Option<CacheTypePolicy>,
    pub inheritance_stats: PolicyInheritanceStats,
    pub updated_at: DateTime<Utc>,
}

/// Partial update payload for `PUT /api/v1/policies/defaults`.
#[derive(Debug, Deserialize, Default)]
pub struct UpdateGlobalPoliciesRequest {
    #[serde(default)]
    pub waf: Option<GlobalWafDefaults>,
    #[serde(default)]
    pub challenge: Option<GlobalChallengeDefaults>,
    #[serde(default)]
    pub bot: Option<GlobalBotDefaults>,
    #[serde(default)]
    pub ai_crawl: Option<GlobalAiCrawlDefaults>,
    #[serde(default)]
    pub geo: Option<GlobalGeoDefaults>,
    #[serde(default)]
    pub proxy_trust: Option<GlobalProxyTrustDefaults>,
    #[serde(default)]
    pub downstream_timeout_secs: Option<u32>,
    #[serde(default)]
    pub tls: Option<GlobalTlsDefaults>,
    /// Absent = unchanged; explicit `null` = clear global default type policy.
    #[serde(
        default,
        deserialize_with = "crate::api::agents::deserialize_present_nullable"
    )]
    pub cache_type_policy: Option<Option<CacheTypePolicy>>,
}

/// Batch request to switch selected sites to inherit (or stop inheriting)
/// selected global policy sections.
#[derive(Debug, Deserialize)]
pub struct ApplyInheritRequest {
    pub site_ids: Vec<Uuid>,
    /// Section names from [`ALL_SECTIONS`], or `["all"]`.
    pub sections: Vec<String>,
    /// `true` to follow global defaults; `false` to detach (keeping current
    /// effective values as per-site custom copies).
    #[serde(default = "default_true")]
    pub inherit: bool,
}

#[derive(Debug, Serialize)]
pub struct ApplyInheritResponse {
    pub updated_sites: usize,
}

fn default_true() -> bool {
    true
}

/// `GET /api/v1/policies/defaults` — any authenticated user may read so site
/// panels can render the effective global values; writes remain admin-only.
async fn show(
    State(state): State<AppState>,
    current: AuthUser,
) -> Result<Json<GlobalPoliciesResponse>, ApiError> {
    let row = load(&state.db).await?;
    let stats = compute_stats(&state.db, &current).await?;
    Ok(Json(to_response(&row, stats)))
}

/// `PUT /api/v1/policies/defaults` — administrators only.
async fn update(
    State(state): State<AppState>,
    current: AuthUser,
    Json(payload): Json<UpdateGlobalPoliciesRequest>,
) -> Result<Json<GlobalPoliciesResponse>, ApiError> {
    current.require_admin().map_err(ApiError::from)?;
    ensure_has_any_field(&payload)?;

    let row = load(&state.db).await?;
    let mut active: global_policy_defaults::ActiveModel = row.into();

    apply_validated_sections(&state.db, &mut active, payload).await?;
    active.updated_at = Set(Utc::now());

    let updated = active.update(&state.db).await?;
    tracing::info!(actor = %current.id, "global policy defaults updated");

    notify_all_config_changed(&state, Some(&current.email)).await;

    let stats = compute_stats(&state.db, &current).await?;
    Ok(Json(to_response(&updated, stats)))
}

/// `POST /api/v1/policies/apply-inherit` — batch-toggle global inheritance
/// across selected sites.
async fn apply_inherit(
    State(state): State<AppState>,
    current: AuthUser,
    Json(payload): Json<ApplyInheritRequest>,
) -> Result<Json<ApplyInheritResponse>, ApiError> {
    require_write(&current)?;
    if payload.site_ids.is_empty() {
        return Err(ApiError::BadRequest(
            "site_ids must not be empty".to_string(),
        ));
    }
    let sections = normalise_sections(&payload.sections)?;
    let globals = load(&state.db).await?;

    let mut updated_sites = 0usize;
    for site_id in &payload.site_ids {
        let site_model = load_site_write(&state.db, *site_id, &current).await?;
        apply_sections_to_site(
            &state.db,
            &site_model,
            &globals,
            &sections,
            payload.inherit,
        )
        .await?;
        crate::api::sites::touch_site(&state, *site_id).await?;
        notify_config_changed(&state, *site_id, Some(&current.email)).await;
        updated_sites += 1;
    }

    Ok(Json(ApplyInheritResponse { updated_sites }))
}

fn ensure_has_any_field(
    payload: &UpdateGlobalPoliciesRequest,
) -> Result<(), ApiError> {
    let any = payload.waf.is_some()
        || payload.challenge.is_some()
        || payload.bot.is_some()
        || payload.ai_crawl.is_some()
        || payload.geo.is_some()
        || payload.proxy_trust.is_some()
        || payload.downstream_timeout_secs.is_some()
        || payload.tls.is_some()
        || payload.cache_type_policy.is_some();
    if !any {
        return Err(ApiError::BadRequest(
            "provide at least one policy section to update".to_string(),
        ));
    }
    Ok(())
}

async fn apply_validated_sections(
    db: &DatabaseConnection,
    active: &mut global_policy_defaults::ActiveModel,
    payload: UpdateGlobalPoliciesRequest,
) -> Result<(), ApiError> {
    if let Some(waf) = payload.waf {
        let validated = validate_waf_defaults(waf)?;
        active.waf_defaults = Set(to_json_value(&validated)?);
    }
    if let Some(challenge) = payload.challenge {
        let validated = validate_challenge_defaults(challenge)?;
        active.challenge_defaults = Set(to_json_value(&validated)?);
    }
    if let Some(bot) = payload.bot {
        let validated = validate_bot_defaults(db, bot).await?;
        active.bot_defaults = Set(to_json_value(&validated)?);
    }
    if let Some(ai_crawl_req) = payload.ai_crawl {
        let validated = validate_ai_crawl_defaults(ai_crawl_req)?;
        active.ai_crawl_defaults = Set(to_json_value(&validated)?);
    }
    if let Some(geo) = payload.geo {
        let validated = validate_geo_defaults(geo)?;
        active.geo_defaults = Set(to_json_value(&validated)?);
    }
    if let Some(proxy_trust) = payload.proxy_trust {
        let validated = validate_proxy_trust_defaults(db, proxy_trust).await?;
        active.proxy_trust_defaults = Set(to_json_value(&validated)?);
    }
    if let Some(secs) = payload.downstream_timeout_secs {
        let validated =
            crate::api::sites::validate_site_downstream_timeout_secs(secs)?;
        active.downstream_timeout_secs = Set(validated);
    }
    if let Some(tls) = payload.tls {
        let validated = validate_tls_defaults(tls)?;
        active.tls_defaults = Set(to_json_value(&validated)?);
    }
    if let Some(policy) = payload.cache_type_policy {
        let stored = match policy {
            Some(p) => {
                cache::validate_cache_type_policy(&p)?;
                Some(to_json_value(&p)?)
            },
            None => None,
        };
        active.cache_type_policy = Set(stored);
    }
    Ok(())
}

fn to_json_value<T: Serialize>(val: &T) -> Result<serde_json::Value, ApiError> {
    serde_json::to_value(val)
        .map_err(|err| ApiError::Internal(format!("serialize defaults: {err}")))
}

fn to_response(
    row: &global_policy_defaults::Model,
    inheritance_stats: PolicyInheritanceStats,
) -> GlobalPoliciesResponse {
    let mut waf = row.parsed_waf();
    waf.body_stage_timeout_secs =
        clamp_body_stage_timeout_secs(waf.body_stage_timeout_secs);
    GlobalPoliciesResponse {
        waf,
        challenge: row.parsed_challenge(),
        bot: row.parsed_bot(),
        ai_crawl: row.parsed_ai_crawl(),
        geo: row.parsed_geo(),
        proxy_trust: row.parsed_proxy_trust(),
        downstream_timeout_secs:
            crate::defaults::normalize_site_downstream_timeout_secs(
                row.downstream_timeout_secs,
            ),
        tls: row.parsed_tls(),
        cache_type_policy: row.parsed_cache_type_policy(),
        inheritance_stats,
        updated_at: row.updated_at,
    }
}

/* ── Validation helpers ────────────────────────────────────────────── */

fn validate_waf_defaults(
    mut waf: GlobalWafDefaults,
) -> Result<GlobalWafDefaults, ApiError> {
    waf.mode = crate::api::waf_settings::normalise_mode(&waf.mode)?;
    if !(1..=4).contains(&waf.paranoia_level) {
        return Err(ApiError::BadRequest(
            "paranoia_level must be between 1 and 4".to_string(),
        ));
    }
    waf.monitor_categories = crate::api::waf_settings::normalise_list(
        &waf.monitor_categories,
        &CATEGORIES,
        "monitor_categories",
    )?;
    waf.monitor_stacks = crate::api::waf_settings::normalise_list(
        &waf.monitor_stacks,
        &STACKS,
        "monitor_stacks",
    )?;
    waf.monitor_managed_rules = crate::api::waf_settings::normalise_rule_ids(
        &waf.monitor_managed_rules,
        "monitor_managed_rules",
    )?;
    waf.body_stage_timeout_secs =
        validate_body_stage_timeout_secs(waf.body_stage_timeout_secs)?;
    Ok(waf)
}

fn validate_challenge_defaults(
    mut cfg: GlobalChallengeDefaults,
) -> Result<GlobalChallengeDefaults, ApiError> {
    if !challenge_level::is_valid(&cfg.default_level) {
        return Err(ApiError::BadRequest(format!(
            "invalid challenge level '{}'",
            cfg.default_level
        )));
    }
    if !(60..=86_400).contains(&cfg.clearance_duration_secs) {
        return Err(ApiError::BadRequest(
            "clearance_duration_secs must be between 60 and 86400".to_string(),
        ));
    }
    if !(1..=10_000_000).contains(&cfg.rate_threshold) {
        return Err(ApiError::BadRequest(
            "rate_threshold must be between 1 and 10000000".to_string(),
        ));
    }
    cfg.exempt_paths =
        crate::api::challenge::validate_exempt_paths(&cfg.exempt_paths)?;
    crate::api::challenge::validate_difficulty(
        "base_difficulty",
        cfg.base_difficulty,
    )?;
    crate::api::challenge::validate_difficulty(
        "max_difficulty",
        cfg.max_difficulty,
    )?;
    crate::api::challenge::validate_difficulty_pair(
        cfg.base_difficulty,
        cfg.max_difficulty,
    )?;
    crate::api::challenge::validate_limit_per_min(
        "issue_limit_per_min",
        cfg.issue_limit_per_min,
    )?;
    crate::api::challenge::validate_limit_per_min(
        "verify_limit_per_min",
        cfg.verify_limit_per_min,
    )?;
    Ok(cfg)
}

async fn validate_bot_defaults(
    db: &DatabaseConnection,
    mut cfg: GlobalBotDefaults,
) -> Result<GlobalBotDefaults, ApiError> {
    if !matches!(
        cfg.action.as_str(),
        "block" | "challenge" | "js_challenge" | "log" | "allow"
    ) {
        return Err(ApiError::BadRequest(format!(
            "unknown bot action '{}'",
            cfg.action
        )));
    }
    cfg.known_bots_whitelist = cfg
        .known_bots_whitelist
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if let Some(group_id) = cfg.verified_ip_group_id {
        let group = ip_groups::Entity::find_by_id(group_id)
            .one(db)
            .await?
            .ok_or_else(|| {
                ApiError::NotFound("verified ip group not found".to_string())
            })?;
        if !group.enabled || !group.is_global {
            return Err(ApiError::BadRequest(
                "global bot verified_ip_group_id must reference an enabled global IP group"
                    .to_string(),
            ));
        }
    }
    Ok(cfg)
}

fn validate_ai_crawl_defaults(
    mut cfg: GlobalAiCrawlDefaults,
) -> Result<GlobalAiCrawlDefaults, ApiError> {
    if !matches!(cfg.default_action.as_str(), "allow" | "monitor" | "block") {
        return Err(ApiError::BadRequest(format!(
            "unknown default_action '{}'",
            cfg.default_action
        )));
    }
    cfg.robots_mode = ai_crawl::check_mode(&cfg.robots_mode, "robots_mode")?;
    cfg.llms_mode = ai_crawl::check_mode(&cfg.llms_mode, "llms_mode")?;
    cfg.robots_body = ai_crawl::check_body(&cfg.robots_body, "robots_body")?;
    cfg.llms_body = ai_crawl::check_body(&cfg.llms_body, "llms_body")?;
    if !(0..=86_400).contains(&cfg.cache_max_age) {
        return Err(ApiError::BadRequest(
            "cache_max_age must be between 0 and 86400".to_string(),
        ));
    }
    cfg.policies = ai_crawl::validate_policies(cfg.policies)?;
    Ok(cfg)
}

fn validate_geo_defaults(
    mut cfg: GlobalGeoDefaults,
) -> Result<GlobalGeoDefaults, ApiError> {
    if !matches!(cfg.mode.as_str(), "block_list" | "allow_list") {
        return Err(ApiError::BadRequest(format!(
            "invalid geo mode '{}'; expected block_list or allow_list",
            cfg.mode
        )));
    }
    if !action::is_valid_geo(&cfg.action) {
        return Err(ApiError::BadRequest(format!(
            "invalid geo action '{}'",
            cfg.action
        )));
    }
    cfg.countries = cfg
        .countries
        .iter()
        .map(|c| c.trim().to_uppercase())
        .filter(|c| {
            c.len() == 2 && c.chars().all(|ch| ch.is_ascii_alphabetic())
        })
        .collect();
    cfg.blocked_asns = cfg
        .blocked_asns
        .iter()
        .map(|a| a.trim().to_uppercase())
        .filter(|a| !a.is_empty())
        .collect();
    let (path, match_type) =
        crate::api::path_exceptions::validate_optional_path(
            &cfg.path,
            Some(&cfg.match_type),
        )?;
    cfg.path = path;
    cfg.match_type = match_type;
    cfg.exempt_ips = validate_geo_exempt_ips(&cfg.exempt_ips)?;
    Ok(cfg)
}

pub(crate) fn validate_geo_exempt_ips(
    ips: &[String],
) -> Result<Vec<String>, ApiError> {
    let mut exempt: Vec<String> = Vec::new();
    for raw in ips {
        let ip = raw.trim();
        if ip.is_empty() {
            continue;
        }
        if ip.parse::<ipnet::IpNet>().is_err()
            && ip.parse::<std::net::IpAddr>().is_err()
        {
            return Err(ApiError::BadRequest(format!(
                "invalid exempt IP address or CIDR: '{ip}'"
            )));
        }
        if !exempt.iter().any(|e| e == ip) {
            exempt.push(ip.to_string());
        }
    }
    if exempt.len() > 1000 {
        return Err(ApiError::BadRequest(
            "at most 1000 exempt IP entries are allowed".to_string(),
        ));
    }
    Ok(exempt)
}

async fn validate_proxy_trust_defaults(
    db: &DatabaseConnection,
    mut cfg: GlobalProxyTrustDefaults,
) -> Result<GlobalProxyTrustDefaults, ApiError> {
    let header = cfg.trusted_header.trim().to_ascii_lowercase();
    if !header.is_empty() && !trusted_header::is_valid(&header) {
        return Err(ApiError::BadRequest(format!(
            "unknown trusted header '{header}'"
        )));
    }
    cfg.trusted_header = if header.is_empty() {
        trusted_header::DEFAULT.to_string()
    } else {
        header
    };
    let mut ranges = Vec::with_capacity(cfg.trusted_proxy_ranges.len());
    for raw in &cfg.trusted_proxy_ranges {
        let Some(parsed) = crate::api::sites::parse_proxy_range(raw) else {
            return Err(ApiError::BadRequest(format!(
                "'{raw}' is not a valid IP or CIDR range"
            )));
        };
        if !ranges.contains(&parsed) {
            ranges.push(parsed);
        }
    }
    cfg.trusted_proxy_ranges = ranges;

    let mut group_ids = Vec::with_capacity(cfg.trusted_proxy_group_ids.len());
    for gid in &cfg.trusted_proxy_group_ids {
        let exists =
            ip_groups::Entity::find_by_id(*gid).one(db).await?.is_some();
        if !exists {
            return Err(ApiError::BadRequest(format!(
                "IP group {gid} does not exist"
            )));
        }
        if !group_ids.contains(gid) {
            group_ids.push(*gid);
        }
    }
    cfg.trusted_proxy_group_ids = group_ids;
    Ok(cfg)
}

fn validate_tls_defaults(
    mut cfg: GlobalTlsDefaults,
) -> Result<GlobalTlsDefaults, ApiError> {
    cfg.min_tls_version =
        crate::api::sites::normalise_tls_version(&cfg.min_tls_version)?;
    cfg.max_tls_version = match cfg.max_tls_version {
        Some(ref raw) if !raw.trim().is_empty() => {
            Some(crate::api::sites::normalise_tls_version(raw)?)
        },
        _ => None,
    };
    let min_rank =
        tls_version::rank(&cfg.min_tls_version).ok_or_else(|| {
            ApiError::BadRequest("unsupported min_tls_version".to_string())
        })?;
    let max_rank = match cfg.max_tls_version.as_deref() {
        None => tls_version::ALL.len() - 1,
        Some(v) => tls_version::rank(v).ok_or_else(|| {
            ApiError::BadRequest("unsupported max_tls_version".to_string())
        })?,
    };
    if min_rank > max_rank {
        return Err(ApiError::BadRequest(
            "min_tls_version cannot exceed max_tls_version".to_string(),
        ));
    }
    if !(0..=crate::api::sites::MAX_HSTS_AGE).contains(&cfg.hsts_max_age) {
        return Err(ApiError::BadRequest(format!(
            "hsts_max_age must be between 0 and {}",
            crate::api::sites::MAX_HSTS_AGE
        )));
    }
    if !cfg.http1_enabled && !cfg.http2_enabled {
        return Err(ApiError::BadRequest(
            "at least one of HTTP/1.1 and HTTP/2 must stay enabled".to_string(),
        ));
    }
    Ok(cfg)
}

/* ── Inheritance statistics ────────────────────────────────────────── */

async fn compute_stats(
    db: &DatabaseConnection,
    current: &AuthUser,
) -> Result<PolicyInheritanceStats, ApiError> {
    let mut site_query = site::Entity::find();
    if !current.is_admin() {
        site_query = site_query.filter(site::Column::UserId.eq(current.id));
    }
    let visible_sites = site_query.all(db).await?;
    let total_sites = visible_sites.len() as u64;
    if visible_sites.is_empty() {
        return Ok(PolicyInheritanceStats::default());
    }

    let site_ids: Vec<Uuid> = visible_sites.iter().map(|s| s.id).collect();
    let mut stats = PolicyInheritanceStats {
        total_sites,
        proxy_trust: visible_sites
            .iter()
            .filter(|s| s.proxy_trust_inherit_global)
            .count() as u64,
        downstream_timeout: visible_sites
            .iter()
            .filter(|s| s.downstream_timeout_inherit_global)
            .count() as u64,
        cache_type_policy: visible_sites
            .iter()
            .filter(|s| s.cache_type_policy_inherit_global)
            .count() as u64,
        failover: visible_sites
            .iter()
            .filter(|s| s.failover_policy == "inherit")
            .count() as u64,
        origin_verify_cert: visible_sites
            .iter()
            .filter(|s| s.origin_verify_cert.is_none())
            .count() as u64,
        ..Default::default()
    };

    stats.waf = waf_settings::Entity::find()
        .filter(waf_settings::Column::SiteId.is_in(site_ids.clone()))
        .filter(waf_settings::Column::InheritGlobal.eq(true))
        .count(db)
        .await?;
    stats.challenge = challenge_settings::Entity::find()
        .filter(challenge_settings::Column::SiteId.is_in(site_ids.clone()))
        .filter(challenge_settings::Column::InheritGlobal.eq(true))
        .count(db)
        .await?;
    stats.bot = bot_protection::Entity::find()
        .filter(bot_protection::Column::SiteId.is_in(site_ids.clone()))
        .filter(bot_protection::Column::InheritGlobal.eq(true))
        .count(db)
        .await?;
    stats.ai_crawl = site_ai_crawl_settings::Entity::find()
        .filter(site_ai_crawl_settings::Column::SiteId.is_in(site_ids.clone()))
        .filter(site_ai_crawl_settings::Column::InheritGlobal.eq(true))
        .count(db)
        .await?;
    stats.geo = geo_rules::Entity::find()
        .filter(geo_rules::Column::SiteId.is_in(site_ids.clone()))
        .filter(geo_rules::Column::InheritGlobal.eq(true))
        .count(db)
        .await?;
    stats.tls = site_ssl::Entity::find()
        .filter(site_ssl::Column::SiteId.is_in(site_ids))
        .filter(site_ssl::Column::TlsPolicyInheritGlobal.eq(true))
        .count(db)
        .await?;

    Ok(stats)
}

/* ── Batch apply-inherit ───────────────────────────────────────────── */

fn normalise_sections(raw: &[String]) -> Result<Vec<String>, ApiError> {
    if raw.is_empty() {
        return Err(ApiError::BadRequest(
            "sections must not be empty".to_string(),
        ));
    }
    let mut out = Vec::new();
    for item in raw {
        let s = item.trim().to_ascii_lowercase();
        if s == "all" {
            return Ok(ALL_SECTIONS.iter().map(|v| (*v).to_string()).collect());
        }
        if !ALL_SECTIONS.contains(&s.as_str()) {
            return Err(ApiError::BadRequest(format!(
                "unknown section '{s}'; allowed: all, {}",
                ALL_SECTIONS.join(", ")
            )));
        }
        if !out.contains(&s) {
            out.push(s);
        }
    }
    Ok(out)
}

async fn apply_sections_to_site(
    db: &DatabaseConnection,
    site_model: &site::Model,
    globals: &global_policy_defaults::Model,
    sections: &[String],
    inherit: bool,
) -> Result<(), ApiError> {
    apply_site_table_sections(db, site_model, globals, sections, inherit)
        .await?;
    if sections.iter().any(|s| s == "waf") {
        set_waf_inherit(db, site_model.id, &globals.parsed_waf(), inherit)
            .await?;
    }
    if sections.iter().any(|s| s == "challenge") {
        set_challenge_inherit(
            db,
            site_model.id,
            &globals.parsed_challenge(),
            inherit,
        )
        .await?;
    }
    if sections.iter().any(|s| s == "bot") {
        set_bot_inherit(db, site_model.id, &globals.parsed_bot(), inherit)
            .await?;
    }
    if sections.iter().any(|s| s == "ai_crawl") {
        set_ai_crawl_inherit(
            db,
            site_model.id,
            &globals.parsed_ai_crawl(),
            inherit,
        )
        .await?;
    }
    if sections.iter().any(|s| s == "geo") {
        set_geo_inherit(db, site_model.id, &globals.parsed_geo(), inherit)
            .await?;
    }
    if sections.iter().any(|s| s == "tls") {
        set_tls_inherit(db, site_model, &globals.parsed_tls(), inherit).await?;
    }
    Ok(())
}

async fn apply_site_table_sections(
    db: &DatabaseConnection,
    site_model: &site::Model,
    globals: &global_policy_defaults::Model,
    sections: &[String],
    inherit: bool,
) -> Result<(), ApiError> {
    let mut active: site::ActiveModel = site_model.clone().into();
    let mut dirty = false;
    if sections.iter().any(|s| s == "proxy_trust") {
        if !inherit && site_model.proxy_trust_inherit_global {
            let g = globals.parsed_proxy_trust();
            active.trust_proxy_headers = Set(g.trust_proxy_headers);
            active.trusted_header = Set(g.trusted_header);
            active.trust_last_hop = Set(g.trust_last_hop);
            active.trusted_proxy_ranges = Set(g.trusted_proxy_ranges);
            active.trusted_proxy_group_ids = Set(g.trusted_proxy_group_ids);
        }
        active.proxy_trust_inherit_global = Set(inherit);
        dirty = true;
    }
    if sections.iter().any(|s| s == "downstream_timeout") {
        if !inherit && site_model.downstream_timeout_inherit_global {
            active.downstream_timeout_secs =
                Set(globals.downstream_timeout_secs);
        }
        active.downstream_timeout_inherit_global = Set(inherit);
        dirty = true;
    }
    if sections.iter().any(|s| s == "cache_type_policy") {
        if !inherit && site_model.cache_type_policy_inherit_global {
            active.cache_type_policy = Set(globals.cache_type_policy.clone());
        }
        active.cache_type_policy_inherit_global = Set(inherit);
        dirty = true;
    }
    if sections.iter().any(|s| s == "failover") && inherit {
        active.failover_policy = Set("inherit".to_string());
        dirty = true;
    }
    if sections.iter().any(|s| s == "origin_verify_cert") && inherit {
        active.origin_verify_cert = Set(None);
        dirty = true;
    }
    if dirty {
        active.updated_at = Set(Utc::now());
        active.update(db).await?;
    }
    Ok(())
}

async fn set_waf_inherit(
    db: &DatabaseConnection,
    site_id: Uuid,
    g: &GlobalWafDefaults,
    inherit: bool,
) -> Result<(), ApiError> {
    let existing = waf_settings::Entity::find()
        .filter(waf_settings::Column::SiteId.eq(site_id))
        .one(db)
        .await?;
    let now = Utc::now();
    match existing {
        Some(row) => {
            let was_inherit = row.inherit_global;
            let mut active: waf_settings::ActiveModel = row.into();
            if !inherit && was_inherit {
                apply_waf_defaults_to_active(&mut active, g);
            }
            active.inherit_global = Set(inherit);
            active.updated_at = Set(now);
            active.update(db).await?;
        },
        None => {
            waf_settings::ActiveModel {
                id: Set(Uuid::new_v4()),
                site_id: Set(site_id),
                waf_enabled: Set(g.waf_enabled),
                mode: Set(g.mode.clone()),
                paranoia_level: Set(g.paranoia_level),
                advanced_mode: Set(g.advanced_mode),
                monitor_categories: Set(g.monitor_categories.clone()),
                monitor_stacks: Set(g.monitor_stacks.clone()),
                monitor_managed_rules: Set(g.monitor_managed_rules.clone()),
                body_stage_timeout_secs: Set(g.body_stage_timeout_secs),
                inherit_global: Set(inherit),
                created_at: Set(now),
                updated_at: Set(now),
            }
            .insert(db)
            .await?;
        },
    }
    Ok(())
}

pub(crate) fn apply_waf_defaults_to_active(
    active: &mut waf_settings::ActiveModel,
    g: &GlobalWafDefaults,
) {
    active.waf_enabled = Set(g.waf_enabled);
    active.mode = Set(g.mode.clone());
    active.paranoia_level = Set(g.paranoia_level);
    active.advanced_mode = Set(g.advanced_mode);
    active.monitor_categories = Set(g.monitor_categories.clone());
    active.monitor_stacks = Set(g.monitor_stacks.clone());
    active.monitor_managed_rules = Set(g.monitor_managed_rules.clone());
    active.body_stage_timeout_secs = Set(g.body_stage_timeout_secs);
}

async fn set_challenge_inherit(
    db: &DatabaseConnection,
    site_id: Uuid,
    g: &GlobalChallengeDefaults,
    inherit: bool,
) -> Result<(), ApiError> {
    let existing = challenge_settings::Entity::find()
        .filter(challenge_settings::Column::SiteId.eq(site_id))
        .one(db)
        .await?;
    let now = Utc::now();
    match existing {
        Some(row) => {
            let was_inherit = row.inherit_global;
            let mut active: challenge_settings::ActiveModel = row.into();
            if !inherit && was_inherit {
                apply_challenge_defaults_to_active(&mut active, g);
            }
            active.inherit_global = Set(inherit);
            active.updated_at = Set(now);
            active.update(db).await?;
        },
        None => {
            challenge_settings::ActiveModel {
                id: Set(Uuid::new_v4()),
                site_id: Set(site_id),
                enabled: Set(g.enabled),
                under_attack_mode: Set(false),
                default_level: Set(g.default_level.clone()),
                clearance_duration_secs: Set(g.clearance_duration_secs),
                rate_threshold: Set(g.rate_threshold),
                exempt_paths: Set(g.exempt_paths.clone()),
                browser_integrity_check: Set(g.browser_integrity_check),
                tls_fingerprint_check: Set(g.tls_fingerprint_check),
                base_difficulty: Set(g.base_difficulty),
                max_difficulty: Set(g.max_difficulty),
                issue_limit_per_min: Set(g.issue_limit_per_min),
                verify_limit_per_min: Set(g.verify_limit_per_min),
                inherit_global: Set(inherit),
                updated_at: Set(now),
            }
            .insert(db)
            .await?;
        },
    }
    Ok(())
}

pub(crate) fn apply_challenge_defaults_to_active(
    active: &mut challenge_settings::ActiveModel,
    g: &GlobalChallengeDefaults,
) {
    active.enabled = Set(g.enabled);
    active.default_level = Set(g.default_level.clone());
    active.clearance_duration_secs = Set(g.clearance_duration_secs);
    active.rate_threshold = Set(g.rate_threshold);
    active.exempt_paths = Set(g.exempt_paths.clone());
    active.browser_integrity_check = Set(g.browser_integrity_check);
    active.tls_fingerprint_check = Set(g.tls_fingerprint_check);
    active.base_difficulty = Set(g.base_difficulty);
    active.max_difficulty = Set(g.max_difficulty);
    active.issue_limit_per_min = Set(g.issue_limit_per_min);
    active.verify_limit_per_min = Set(g.verify_limit_per_min);
}

async fn set_bot_inherit(
    db: &DatabaseConnection,
    site_id: Uuid,
    g: &GlobalBotDefaults,
    inherit: bool,
) -> Result<(), ApiError> {
    let existing = bot_protection::Entity::find()
        .filter(bot_protection::Column::SiteId.eq(site_id))
        .one(db)
        .await?;
    let now = Utc::now();
    match existing {
        Some(row) => {
            let was_inherit = row.inherit_global;
            let mut active: bot_protection::ActiveModel = row.into();
            if !inherit && was_inherit {
                apply_bot_defaults_to_active(&mut active, g);
            }
            active.inherit_global = Set(inherit);
            active.updated_at = Set(now);
            active.update(db).await?;
        },
        None => {
            bot_protection::ActiveModel {
                id: Set(Uuid::new_v4()),
                site_id: Set(site_id),
                enabled: Set(g.enabled),
                ua_analysis: Set(g.ua_analysis),
                js_detection: Set(true),
                tls_fingerprint: Set(false),
                behavioral_analysis: Set(false),
                action: Set(g.action.clone()),
                known_bots_whitelist: Set(serde_json::json!(
                    g.known_bots_whitelist
                )),
                verified_ip_group_id: Set(g.verified_ip_group_id),
                ip_verification_enabled: Set(g.ip_verification_enabled),
                dns_verification_enabled: Set(g.dns_verification_enabled),
                inherit_global: Set(inherit),
                updated_at: Set(now),
            }
            .insert(db)
            .await?;
        },
    }
    Ok(())
}

pub(crate) fn apply_bot_defaults_to_active(
    active: &mut bot_protection::ActiveModel,
    g: &GlobalBotDefaults,
) {
    active.enabled = Set(g.enabled);
    active.ua_analysis = Set(g.ua_analysis);
    active.action = Set(g.action.clone());
    active.known_bots_whitelist =
        Set(serde_json::json!(g.known_bots_whitelist));
    active.verified_ip_group_id = Set(g.verified_ip_group_id);
    active.ip_verification_enabled = Set(g.ip_verification_enabled);
    active.dns_verification_enabled = Set(g.dns_verification_enabled);
}

async fn set_ai_crawl_inherit(
    db: &DatabaseConnection,
    site_id: Uuid,
    g: &GlobalAiCrawlDefaults,
    inherit: bool,
) -> Result<(), ApiError> {
    let existing = site_ai_crawl_settings::Entity::find()
        .filter(site_ai_crawl_settings::Column::SiteId.eq(site_id))
        .one(db)
        .await?;
    let now = Utc::now();
    match existing {
        Some(row) => {
            let was_inherit = row.inherit_global;
            let mut active: site_ai_crawl_settings::ActiveModel = row.into();
            if !inherit && was_inherit {
                apply_ai_crawl_defaults_to_active(&mut active, g);
                ai_crawl::replace_site_policies(db, site_id, &g.policies)
                    .await?;
            }
            active.inherit_global = Set(inherit);
            active.updated_at = Set(now);
            active.update(db).await?;
        },
        None => {
            site_ai_crawl_settings::ActiveModel {
                id: Set(Uuid::new_v4()),
                site_id: Set(site_id),
                enabled: Set(g.enabled),
                default_action: Set(g.default_action.clone()),
                robots_mode: Set(g.robots_mode.clone()),
                robots_body: Set(g.robots_body.clone()),
                llms_mode: Set(g.llms_mode.clone()),
                llms_body: Set(g.llms_body.clone()),
                llms_include_routes: Set(g.llms_include_routes),
                cache_max_age: Set(g.cache_max_age),
                content_signal_search: Set(g.content_signal_search),
                content_signal_ai_train: Set(g.content_signal_ai_train),
                content_signal_ai_input: Set(g.content_signal_ai_input),
                inherit_global: Set(inherit),
                created_at: Set(now),
                updated_at: Set(now),
            }
            .insert(db)
            .await?;
            if !inherit && !g.policies.is_empty() {
                ai_crawl::replace_site_policies(db, site_id, &g.policies)
                    .await?;
            }
        },
    }
    Ok(())
}

pub(crate) fn apply_ai_crawl_defaults_to_active(
    active: &mut site_ai_crawl_settings::ActiveModel,
    g: &GlobalAiCrawlDefaults,
) {
    active.enabled = Set(g.enabled);
    active.default_action = Set(g.default_action.clone());
    active.robots_mode = Set(g.robots_mode.clone());
    active.robots_body = Set(g.robots_body.clone());
    active.llms_mode = Set(g.llms_mode.clone());
    active.llms_body = Set(g.llms_body.clone());
    active.llms_include_routes = Set(g.llms_include_routes);
    active.cache_max_age = Set(g.cache_max_age);
    active.content_signal_search = Set(g.content_signal_search);
    active.content_signal_ai_train = Set(g.content_signal_ai_train);
    active.content_signal_ai_input = Set(g.content_signal_ai_input);
}

async fn set_geo_inherit(
    db: &DatabaseConnection,
    site_id: Uuid,
    g: &GlobalGeoDefaults,
    inherit: bool,
) -> Result<(), ApiError> {
    let existing = geo_rules::Entity::find()
        .filter(geo_rules::Column::SiteId.eq(site_id))
        .one(db)
        .await?;
    let now = Utc::now();
    match existing {
        Some(row) => {
            let was_inherit = row.inherit_global;
            let mut active: geo_rules::ActiveModel = row.into();
            if !inherit && was_inherit {
                apply_geo_defaults_to_active(&mut active, g);
            }
            active.inherit_global = Set(inherit);
            active.updated_at = Set(now);
            active.update(db).await?;
        },
        None => {
            geo_rules::ActiveModel {
                id: Set(Uuid::new_v4()),
                site_id: Set(site_id),
                enabled: Set(g.enabled),
                mode: Set(g.mode.clone()),
                countries: Set(g.countries.clone()),
                blocked_asns: Set(g.blocked_asns.clone()),
                exempt_ips: Set(g.exempt_ips.clone()),
                block_unknown: Set(g.block_unknown),
                action: Set(g.action.clone()),
                path: Set(g.path.clone()),
                match_type: Set(g.match_type.clone()),
                inherit_global: Set(inherit),
                updated_at: Set(now),
            }
            .insert(db)
            .await?;
        },
    }
    Ok(())
}

pub(crate) fn apply_geo_defaults_to_active(
    active: &mut geo_rules::ActiveModel,
    g: &GlobalGeoDefaults,
) {
    active.enabled = Set(g.enabled);
    active.mode = Set(g.mode.clone());
    active.countries = Set(g.countries.clone());
    active.blocked_asns = Set(g.blocked_asns.clone());
    active.exempt_ips = Set(g.exempt_ips.clone());
    active.block_unknown = Set(g.block_unknown);
    active.action = Set(g.action.clone());
    active.path = Set(g.path.clone());
    active.match_type = Set(g.match_type.clone());
}

async fn set_tls_inherit(
    db: &DatabaseConnection,
    site_model: &site::Model,
    g: &GlobalTlsDefaults,
    inherit: bool,
) -> Result<(), ApiError> {
    let existing = site_ssl::Entity::find()
        .filter(site_ssl::Column::SiteId.eq(site_model.id))
        .one(db)
        .await?;
    match existing {
        Some(row) => {
            let was_inherit = row.tls_policy_inherit_global;
            let mut active: site_ssl::ActiveModel = row.into();
            if !inherit && was_inherit {
                apply_tls_defaults_to_active(&mut active, g);
            }
            active.tls_policy_inherit_global = Set(inherit);
            active.update(db).await?;
        },
        None => {
            site_ssl::ActiveModel {
                id: Set(Uuid::new_v4()),
                site_id: Set(site_model.id),
                cert_pem: Set(None),
                key_pem: Set(None),
                issuer: Set(None),
                domain: Set(site_model.domain.clone()),
                expires_at: Set(None),
                auto_renew: Set(true),
                acme_email: Set(None),
                acme_challenge_type: Set(None),
                acme_dns_provider: Set(None),
                acme_dns_config: Set(None),
                https_enabled: Set(false),
                min_tls_version: Set(g.min_tls_version.clone()),
                max_tls_version: Set(g.max_tls_version.clone()),
                self_signed: Set(false),
                certificate_id: Set(None),
                mtls_enabled: Set(false),
                mtls_client_ca: Set(None),
                mtls_organization: Set(None),
                mtls_require_client_cert: Set(false),
                hsts_enabled: Set(g.hsts_enabled),
                hsts_max_age: Set(g.hsts_max_age),
                always_use_https: Set(g.always_use_https),
                http1_enabled: Set(g.http1_enabled),
                http2_enabled: Set(g.http2_enabled),
                pq_mode: Set(pq_mode::PREFER.to_string()),
                last_tls_version: Set(None),
                last_kx_group: Set(None),
                last_pq: Set(None),
                last_posture_at: Set(None),
                last_tls_backend: Set(None),
                last_pq_available: Set(None),
                tls_policy_inherit_global: Set(inherit),
                created_at: Set(Utc::now()),
            }
            .insert(db)
            .await?;
        },
    }
    Ok(())
}

pub(crate) fn apply_tls_defaults_to_active(
    active: &mut site_ssl::ActiveModel,
    g: &GlobalTlsDefaults,
) {
    active.min_tls_version = Set(g.min_tls_version.clone());
    active.max_tls_version = Set(g.max_tls_version.clone());
    active.hsts_enabled = Set(g.hsts_enabled);
    active.hsts_max_age = Set(g.hsts_max_age);
    active.always_use_https = Set(g.always_use_https);
    active.http1_enabled = Set(g.http1_enabled);
    active.http2_enabled = Set(g.http2_enabled);
}

/* ── Shared singleton loader ───────────────────────────────────────── */

/// Reads the singleton `global_policy_defaults` row, lazily inserting defaults
/// if absent (e.g. against a freshly bootstrapped database).
pub async fn load<C: sea_orm::ConnectionTrait>(
    db: &C,
) -> Result<global_policy_defaults::Model, ApiError> {
    if let Some(row) = global_policy_defaults::Entity::find_by_id(DEFAULTS_ID)
        .one(db)
        .await?
    {
        return Ok(row);
    }

    let insert = default_active_model();
    let ignore_conflict =
        OnConflict::column(global_policy_defaults::Column::Id)
            .do_nothing()
            .to_owned();
    match global_policy_defaults::Entity::insert(insert)
        .on_conflict(ignore_conflict)
        .exec(db)
        .await
    {
        Ok(_) | Err(DbErr::RecordNotInserted) => {},
        Err(err) => return Err(err.into()),
    }

    global_policy_defaults::Entity::find_by_id(DEFAULTS_ID)
        .one(db)
        .await?
        .ok_or_else(|| {
            ApiError::Internal(
                "global policy defaults row vanished".to_string(),
            )
        })
}

fn default_active_model() -> global_policy_defaults::ActiveModel {
    global_policy_defaults::ActiveModel {
        id: Set(DEFAULTS_ID),
        waf_defaults: Set(serde_json::to_value(GlobalWafDefaults::default())
            .unwrap_or(serde_json::Value::Null)),
        challenge_defaults: Set(serde_json::to_value(
            GlobalChallengeDefaults::default(),
        )
        .unwrap_or(serde_json::Value::Null)),
        bot_defaults: Set(serde_json::to_value(GlobalBotDefaults::default())
            .unwrap_or(serde_json::Value::Null)),
        ai_crawl_defaults: Set(serde_json::to_value(
            GlobalAiCrawlDefaults::default(),
        )
        .unwrap_or(serde_json::Value::Null)),
        geo_defaults: Set(serde_json::to_value(GlobalGeoDefaults::default())
            .unwrap_or(serde_json::Value::Null)),
        proxy_trust_defaults: Set(serde_json::to_value(
            GlobalProxyTrustDefaults::default(),
        )
        .unwrap_or(serde_json::Value::Null)),
        downstream_timeout_secs: Set(
            crate::defaults::DEFAULT_SITE_DOWNSTREAM_TIMEOUT_SECS,
        ),
        tls_defaults: Set(serde_json::to_value(GlobalTlsDefaults::default())
            .unwrap_or(serde_json::Value::Null)),
        cache_type_policy: Set(None),
        updated_at: Set(Utc::now()),
    }
}

/* ── Effective config resolvers (shared by REST + gRPC) ────────────── */

pub fn resolve_waf(
    site_row: Option<waf_settings::Model>,
    globals: &global_policy_defaults::Model,
) -> Option<waf_settings::Model> {
    let mut row = site_row?;
    if row.inherit_global {
        let g = globals.parsed_waf();
        row.waf_enabled = g.waf_enabled;
        row.mode = g.mode;
        row.paranoia_level = g.paranoia_level;
        row.advanced_mode = g.advanced_mode;
        row.monitor_categories = g.monitor_categories;
        row.monitor_stacks = g.monitor_stacks;
        row.monitor_managed_rules = g.monitor_managed_rules;
        row.body_stage_timeout_secs = g.body_stage_timeout_secs;
    }
    Some(row)
}

pub fn resolve_challenge(
    site_row: Option<challenge_settings::Model>,
    globals: &global_policy_defaults::Model,
) -> Option<challenge_settings::Model> {
    let mut row = site_row?;
    if row.inherit_global {
        let g = globals.parsed_challenge();
        // `under_attack_mode` stays strictly per-site; when active on this
        // site, the challenge gate must remain enabled regardless of the
        // global default switch.
        row.enabled = g.enabled || row.under_attack_mode;
        row.default_level = g.default_level;
        row.clearance_duration_secs = g.clearance_duration_secs;
        row.rate_threshold = g.rate_threshold;
        row.exempt_paths = g.exempt_paths;
        row.browser_integrity_check = g.browser_integrity_check;
        row.tls_fingerprint_check = g.tls_fingerprint_check;
        row.base_difficulty = g.base_difficulty;
        row.max_difficulty = g.max_difficulty;
        row.issue_limit_per_min = g.issue_limit_per_min;
        row.verify_limit_per_min = g.verify_limit_per_min;
    }
    Some(row)
}

pub fn resolve_bot(
    site_row: Option<bot_protection::Model>,
    globals: &global_policy_defaults::Model,
) -> Option<bot_protection::Model> {
    let mut row = site_row?;
    if row.inherit_global {
        let g = globals.parsed_bot();
        row.enabled = g.enabled;
        row.ua_analysis = g.ua_analysis;
        row.action = g.action;
        row.known_bots_whitelist = serde_json::json!(g.known_bots_whitelist);
        row.verified_ip_group_id = g.verified_ip_group_id;
        row.ip_verification_enabled = g.ip_verification_enabled;
        row.dns_verification_enabled = g.dns_verification_enabled;
    }
    Some(row)
}

pub fn resolve_ai_crawl(
    settings: AiCrawlSettings,
    policies: Vec<AiBotPolicyView>,
    inherit_global: bool,
    globals: &global_policy_defaults::Model,
) -> (AiCrawlSettings, Vec<AiBotPolicyView>) {
    if !inherit_global {
        return (settings, policies);
    }
    let g = globals.parsed_ai_crawl();
    let effective = AiCrawlSettings {
        enabled: g.enabled,
        default_action: g.default_action,
        robots_mode: g.robots_mode,
        robots_body: g.robots_body,
        llms_mode: g.llms_mode,
        llms_body: g.llms_body,
        llms_include_routes: g.llms_include_routes,
        cache_max_age: g.cache_max_age,
        content_signal_search: g.content_signal_search,
        content_signal_ai_train: g.content_signal_ai_train,
        content_signal_ai_input: g.content_signal_ai_input,
    };
    (effective, g.policies)
}

pub fn resolve_geo(
    site_row: Option<geo_rules::Model>,
    globals: &global_policy_defaults::Model,
) -> Option<geo_rules::Model> {
    let mut row = site_row?;
    if row.inherit_global {
        let g = globals.parsed_geo();
        row.enabled = g.enabled;
        row.mode = g.mode;
        row.countries = g.countries;
        row.blocked_asns = g.blocked_asns;
        row.exempt_ips = g.exempt_ips;
        row.block_unknown = g.block_unknown;
        row.action = g.action;
        row.path = g.path;
        row.match_type = g.match_type;
    }
    Some(row)
}

pub fn resolve_ssl(
    site_row: Option<site_ssl::Model>,
    globals: &global_policy_defaults::Model,
) -> Option<site_ssl::Model> {
    let mut row = site_row?;
    if row.tls_policy_inherit_global {
        let g = globals.parsed_tls();
        row.min_tls_version = g.min_tls_version;
        row.max_tls_version = g.max_tls_version;
        row.hsts_enabled = g.hsts_enabled;
        row.hsts_max_age = g.hsts_max_age;
        row.always_use_https = g.always_use_https;
        row.http1_enabled = g.http1_enabled;
        row.http2_enabled = g.http2_enabled;
    }
    Some(row)
}

pub fn resolve_site_fields(
    site_row: &site::Model,
    globals: &global_policy_defaults::Model,
) -> site::Model {
    let mut out = site_row.clone();
    if out.proxy_trust_inherit_global {
        let g = globals.parsed_proxy_trust();
        out.trust_proxy_headers = g.trust_proxy_headers;
        out.trusted_header = g.trusted_header;
        out.trust_last_hop = g.trust_last_hop;
        out.trusted_proxy_ranges = g.trusted_proxy_ranges;
        out.trusted_proxy_group_ids = g.trusted_proxy_group_ids;
    }
    if out.downstream_timeout_inherit_global {
        out.downstream_timeout_secs = globals.downstream_timeout_secs;
    }
    if out.cache_type_policy_inherit_global {
        out.cache_type_policy = globals.cache_type_policy.clone();
    }
    out
}

/// Seeds initial per-site settings rows with `inherit_global = true` for a
/// freshly created site so it immediately follows the global defaults.
pub(crate) async fn seed_new_site_inheritance(
    db: &DatabaseConnection,
    site_id: Uuid,
) -> Result<(), ApiError> {
    let globals = load(db).await?;
    let now = Utc::now();

    let w = globals.parsed_waf();
    waf_settings::ActiveModel {
        id: Set(Uuid::new_v4()),
        site_id: Set(site_id),
        waf_enabled: Set(w.waf_enabled),
        mode: Set(w.mode),
        paranoia_level: Set(w.paranoia_level),
        advanced_mode: Set(w.advanced_mode),
        monitor_categories: Set(w.monitor_categories),
        monitor_stacks: Set(w.monitor_stacks),
        monitor_managed_rules: Set(w.monitor_managed_rules),
        body_stage_timeout_secs: Set(w.body_stage_timeout_secs),
        inherit_global: Set(true),
        created_at: Set(now),
        updated_at: Set(now),
    }
    .insert(db)
    .await?;

    let c = globals.parsed_challenge();
    challenge_settings::ActiveModel {
        id: Set(Uuid::new_v4()),
        site_id: Set(site_id),
        enabled: Set(c.enabled),
        under_attack_mode: Set(false),
        default_level: Set(c.default_level),
        clearance_duration_secs: Set(c.clearance_duration_secs),
        rate_threshold: Set(c.rate_threshold),
        exempt_paths: Set(c.exempt_paths),
        browser_integrity_check: Set(c.browser_integrity_check),
        tls_fingerprint_check: Set(c.tls_fingerprint_check),
        base_difficulty: Set(c.base_difficulty),
        max_difficulty: Set(c.max_difficulty),
        issue_limit_per_min: Set(c.issue_limit_per_min),
        verify_limit_per_min: Set(c.verify_limit_per_min),
        inherit_global: Set(true),
        updated_at: Set(now),
    }
    .insert(db)
    .await?;

    let b = globals.parsed_bot();
    bot_protection::ActiveModel {
        id: Set(Uuid::new_v4()),
        site_id: Set(site_id),
        enabled: Set(b.enabled),
        ua_analysis: Set(b.ua_analysis),
        js_detection: Set(true),
        tls_fingerprint: Set(false),
        behavioral_analysis: Set(false),
        action: Set(b.action),
        known_bots_whitelist: Set(serde_json::json!(b.known_bots_whitelist)),
        verified_ip_group_id: Set(b.verified_ip_group_id),
        ip_verification_enabled: Set(b.ip_verification_enabled),
        dns_verification_enabled: Set(b.dns_verification_enabled),
        inherit_global: Set(true),
        updated_at: Set(now),
    }
    .insert(db)
    .await?;

    let a = globals.parsed_ai_crawl();
    site_ai_crawl_settings::ActiveModel {
        id: Set(Uuid::new_v4()),
        site_id: Set(site_id),
        enabled: Set(a.enabled),
        default_action: Set(a.default_action),
        robots_mode: Set(a.robots_mode),
        robots_body: Set(a.robots_body),
        llms_mode: Set(a.llms_mode),
        llms_body: Set(a.llms_body),
        llms_include_routes: Set(a.llms_include_routes),
        cache_max_age: Set(a.cache_max_age),
        content_signal_search: Set(a.content_signal_search),
        content_signal_ai_train: Set(a.content_signal_ai_train),
        content_signal_ai_input: Set(a.content_signal_ai_input),
        inherit_global: Set(true),
        created_at: Set(now),
        updated_at: Set(now),
    }
    .insert(db)
    .await?;

    let g = globals.parsed_geo();
    geo_rules::ActiveModel {
        id: Set(Uuid::new_v4()),
        site_id: Set(site_id),
        enabled: Set(g.enabled),
        mode: Set(g.mode),
        countries: Set(g.countries),
        blocked_asns: Set(g.blocked_asns),
        exempt_ips: Set(g.exempt_ips),
        block_unknown: Set(g.block_unknown),
        action: Set(g.action),
        path: Set(g.path),
        match_type: Set(g.match_type),
        inherit_global: Set(true),
        updated_at: Set(now),
    }
    .insert(db)
    .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_globals() -> global_policy_defaults::Model {
        global_policy_defaults::Model {
            id: 1,
            waf_defaults: serde_json::json!({
                "waf_enabled": true,
                "mode": "block",
                "paranoia_level": 3,
                "advanced_mode": true,
                "monitor_categories": ["xss"],
                "monitor_stacks": ["php"],
                "monitor_managed_rules": ["WAFRED-1010"],
                "body_stage_timeout_secs": 15
            }),
            challenge_defaults: serde_json::json!({
                "enabled": false,
                "default_level": "managed",
                "clearance_duration_secs": 3600,
                "rate_threshold": 50,
                "exempt_paths": ["/health"],
                "browser_integrity_check": true,
                "tls_fingerprint_check": true,
                "base_difficulty": 18,
                "max_difficulty": 22,
                "issue_limit_per_min": 60,
                "verify_limit_per_min": 120
            }),
            bot_defaults: serde_json::to_value(GlobalBotDefaults::default())
                .unwrap(),
            ai_crawl_defaults: serde_json::to_value(
                GlobalAiCrawlDefaults::default(),
            )
            .unwrap(),
            geo_defaults: serde_json::to_value(GlobalGeoDefaults::default())
                .unwrap(),
            proxy_trust_defaults: serde_json::json!({
                "trust_proxy_headers": true,
                "trusted_header": "cf-connecting-ip",
                "trust_last_hop": false,
                "trusted_proxy_ranges": ["173.245.48.0/20"],
                "trusted_proxy_group_ids": []
            }),
            downstream_timeout_secs: 120,
            tls_defaults: serde_json::json!({
                "min_tls_version": "1.3",
                "max_tls_version": null,
                "hsts_enabled": true,
                "hsts_max_age": 31536000,
                "always_use_https": true,
                "http1_enabled": true,
                "http2_enabled": true
            }),
            cache_type_policy: None,
            updated_at: Utc::now(),
        }
    }

    #[test]
    fn geo_exempt_ips_validate_and_deduplicate() {
        let ips = vec![
            " 192.0.2.1 ".into(),
            "2001:db8::/32".into(),
            "192.0.2.1".into(),
            " ".into(),
        ];
        assert_eq!(
            validate_geo_exempt_ips(&ips).unwrap(),
            vec!["192.0.2.1", "2001:db8::/32"]
        );
        assert!(validate_geo_exempt_ips(&["192.0.2.999".into()]).is_err());
        let too_many: Vec<String> = (0..1001)
            .map(|i| format!("10.0.{}.{}/32", i / 256, i % 256))
            .collect();
        assert!(validate_geo_exempt_ips(&too_many).is_err());
    }

    #[test]
    fn geo_exempt_ips_follow_inheritance_and_switch_to_custom() {
        let mut globals = sample_globals();
        globals.geo_defaults =
            serde_json::json!({"exempt_ips": ["198.51.100.0/24"]});
        let row = geo_rules::Model {
            id: Uuid::new_v4(),
            site_id: Uuid::new_v4(),
            enabled: true,
            mode: "block_list".into(),
            countries: vec![],
            blocked_asns: vec![],
            exempt_ips: vec!["192.0.2.1".into()],
            block_unknown: false,
            action: "block".into(),
            path: String::new(),
            match_type: "prefix".into(),
            inherit_global: false,
            updated_at: Utc::now(),
        };
        assert_eq!(
            resolve_geo(Some(row.clone()), &globals).unwrap().exempt_ips,
            vec!["192.0.2.1"]
        );
        let mut inherited = row;
        inherited.inherit_global = true;
        assert_eq!(
            resolve_geo(Some(inherited.clone()), &globals)
                .unwrap()
                .exempt_ips,
            vec!["198.51.100.0/24"]
        );
        let mut active: geo_rules::ActiveModel = inherited.into();
        apply_geo_defaults_to_active(&mut active, &globals.parsed_geo());
        assert_eq!(active.exempt_ips.unwrap(), vec!["198.51.100.0/24"]);
    }

    #[test]
    fn resolve_challenge_preserves_per_site_under_attack_mode() {
        let globals = sample_globals();
        let row = challenge_settings::Model {
            id: Uuid::new_v4(),
            site_id: Uuid::new_v4(),
            enabled: false,
            under_attack_mode: true,
            default_level: "none".to_string(),
            clearance_duration_secs: 600,
            rate_threshold: 200,
            exempt_paths: Vec::new(),
            browser_integrity_check: false,
            tls_fingerprint_check: false,
            base_difficulty: 20,
            max_difficulty: 24,
            issue_limit_per_min: 120,
            verify_limit_per_min: 300,
            inherit_global: true,
            updated_at: Utc::now(),
        };
        let resolved = resolve_challenge(Some(row), &globals).unwrap();
        assert!(resolved.under_attack_mode);
        assert!(
            resolved.enabled,
            "per-site under_attack_mode must keep challenge gate enabled"
        );
        assert_eq!(resolved.default_level, "managed");
        assert_eq!(resolved.clearance_duration_secs, 3600);
        assert_eq!(resolved.base_difficulty, 18);
    }

    #[test]
    fn resolve_waf_respects_custom_override() {
        let globals = sample_globals();
        let now = Utc::now();
        let custom = waf_settings::Model {
            id: Uuid::new_v4(),
            site_id: Uuid::new_v4(),
            waf_enabled: true,
            mode: "monitor".to_string(),
            paranoia_level: 1,
            advanced_mode: false,
            monitor_categories: Vec::new(),
            monitor_stacks: Vec::new(),
            monitor_managed_rules: Vec::new(),
            body_stage_timeout_secs: 30,
            inherit_global: false,
            created_at: now,
            updated_at: now,
        };
        let resolved = resolve_waf(Some(custom.clone()), &globals).unwrap();
        assert_eq!(resolved.mode, "monitor");
        assert_eq!(resolved.paranoia_level, 1);

        let mut inherited = custom;
        inherited.inherit_global = true;
        let resolved = resolve_waf(Some(inherited), &globals).unwrap();
        assert_eq!(resolved.mode, "block");
        assert_eq!(resolved.paranoia_level, 3);
        assert_eq!(resolved.body_stage_timeout_secs, 15);
    }

    #[test]
    fn normalise_sections_expands_all_and_rejects_unknown() {
        let all = normalise_sections(&["all".to_string()]).unwrap();
        assert_eq!(all.len(), ALL_SECTIONS.len());
        assert!(normalise_sections(&["bogus".to_string()]).is_err());
        assert!(normalise_sections(&[]).is_err());
    }
}
