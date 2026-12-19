# UPSTREAM.md — WAFred 的双上游策略与维护边界

WAFred 是独立维护、保持独立品牌特性的项目，基于 Apache-2.0 许可的
[`shuaiZend/PingWAF`](https://github.com/shuaiZend/PingWAF) 代码库继续开发，并实行**双上游同步策略**：

1. **产品功能上游（`pingwaf-upstream` → `https://github.com/shuaiZend/PingWAF.git`）**：**持续跟进并同步**上游新功能、规则增强与安全修复；但每次同步必须严格保持 WAFred 独立品牌、独立命名空间（`wafred` / `wafred-*` / `WAFRED_*` / `/_wafred/*` / `__wafred_clearance` / `WAFRED-*`）、独立发布版本号（`1.0.x`）与本地安全/部署策略，禁止品牌回退。
2. **代理底座技术上游（`pingap-upstream` → `https://github.com/vicanso/pingap.git`）**：PingWAF 本身包含从 `vicanso/pingap` 硬分叉并深度改造的 `pingap-*` 代理层（与上游无共同 git 祖先）；WAFred 对 `pingap-upstream` 实行**按需人工移植**安全修复与高价值能力，不直接 `git merge`。

来源版权、许可与致谢完整保留在本仓库，详见 [LICENSE](./LICENSE) 与 [NOTICE](./NOTICE)。本文档说明代码来源、模块边界、双上游同步流程与测试归属。

## Pingora 归属

代理层的异步网络底座是 Cloudflare 的 [Pingora](https://github.com/cloudflare/pingora)（当前 pin 在 0.9.1，见根 `Cargo.toml` 的 `[workspace.dependencies]`）——pingap 自身即构建于 Pingora 之上，WAFred 继承了这一层次。对 Pingora 的归属说明与 pingap 的致谢一并保留：README（英文/中文）的 Acknowledgements 一节同时致谢 pingap 与 Pingora，上游版权声明与 Apache-2.0 许可（[LICENSE](./LICENSE)）继续随发布物保留。WAFred 与 Cloudflare、pingap 维护者均无隶属或背书关系。

## 模块归属

| 归属 | 模块 | 说明 |
|---|---|---|
| **上游继承**（深度改造后维护） | `pingap-{acme,cache,certificate,config,core,discovery,health,imageoptim,location,logger,otel,performance,plugin,proxy,pyroscope,sentry,upstream,util,webhook}` | 反向代理底座：Pingora 生命周期、TLS/ACME、上游 LB、边缘缓存、插件框架及 `pingap-plugin/src/` 下的约 30 个内置插件 |
| **WAFred 自有** | `wafred-{server,proto,agent,waf,challenge,profiler,system,tunnel}` | 控制面（Axum API + SeaORM + gRPC 服务）、协议真源、数据面 agent、WAF 检测引擎、挑战子系统、插桩归因、系统观测与出向隧道；Cargo 包名与源码目录均使用 `wafred-*` |
| **WAFred 自有** | `web/` | 内嵌管理控制台（WAFred DB-backed 界面；`pingap-*` 配置结构体的管理页属 pingap 兼容模式遗留） |
| **WAFred 自有** | `src/`（根 bin） | CLI 装配：`wafred`（唯一 WAFred 命令）与 `pingap`（代理兼容模式入口）共用 `src/main.rs` |

继承部分的修改原则：只做 WAFred 需要的最小改动，保持上游代码结构可辨识，便于日后人工对照上游修复。

## 上游同步流程（双上游策略）

### A. 同步 `pingwaf-upstream`（产品新功能与安全修复，持续同步）

1. 配置并抓取上游（仅拉取，不推送）：
   ```bash
   git remote add pingwaf-upstream https://github.com/shuaiZend/PingWAF.git
   git fetch pingwaf-upstream --tags
   ```
2. 在独立同步分支审阅上游差异，按功能/版本执行 `git merge --no-ff` 或分批 `git cherry-pick`：
   - 任何涉及品牌、路径、环境变量、包名、路由、Cookie、响应头、托管规则 ID、容器镜像、文档仓库链接的变更，**一律以 WAFred 当前命名空间为准**，不得回退为 `pingwaf` / `PINGWAF_*` / `shuaiZend/WAFred`。
   - 任何数据库迁移必须遵循 append-only 原则，确保编号不与本地迁移冲突，并在临时 PostgreSQL 上跑通 `schema_matches_models` 门禁。
   - 若上游新增了 workspace crate（如 `tunnel`），必须同步更新 `Dockerfile`、`Dockerfile.perf` 与 `.github/workflows/release.yml`。
3. 合并/适配完成后**必须依次通过以下门禁**：
   - `./scripts/check-brand.sh`（品牌防回退、许可完整与 Dockerfile 成员齐备校验）
   - `make check-docs`（文档链接与 API 路由覆盖）
   - `make lint`、`make test`（以及涉及 TLS 时的 `make lint-rustls` / `make test-rustls`）
   - `cd web && npm ci && npm run lint && npm test && npm run build`
4. 在 `CHANGELOG.md` 与本节记录同步范围（上游 tag/commit 与本地合并 commit）。

#### 已同步记录

- **PingWAF v0.33.36 → [v0.33.39](https://github.com/shuaiZend/PingWAF/releases/tag/v0.33.39)**（上游 4d3a42a6 → 7dc2d8d0，基于 WAFred 1.0.9 的 22c67a27，开发版 1.0.10）。同步请求重定向、HTTP/2 Cookie 合并、按节点范围和标签下发站点、Compose 登录配置及后台改进。沿用 WAFred 迁移历史、端口绑定、全局策略和发布命名，在设置的关于区域展示 PingWAF 源码地址。

- **PingWAF `v0.33.27` → `v0.33.36`（2026-12-12，WAFred 1.0.9，同步分支 `codex/pingwaf-sync-v0.33.36`；上游 `4d3a42a6`）**：同步站点自动封禁、规则例外、控制台登录策略与 OIDC、证书元数据回填、URI/维护插件、请求体上限、HTTP/Host/IP 解析、WAF 规则检测与代理和控制台修复。上游迁移编号 `123`–`129` 映射到 WAFred `126`–`132`，本地已发布的地理例外迁移移至 `133`；保留 WAFred Passkey 登录与品牌/部署命名。

- **PingWAF `v0.32.17` → `v0.32.31`（2026-11-17，合并提交 `7b50c618`，上游 `f2a40f67`）**：
  - WAFred 1.0.0 初始基线最接近 PingWAF `v0.32.17`。本次移入路径范围访问控制、受认证保护且默认关闭的 Agent 自升级、Agent 对端地址/版本展示、访问日志上游状态和 `Server-Timing` 数据，以及请求扫描资源限制、Passkey/MCP 权限校验、挑战通行凭据 Host 绑定、双栈客户端地址规范化、Agent 快照持久化和 TLS 握手超时修复。
- **PingWAF `v0.32.31` → `v0.33.3`（2026-11-27，合并提交 `e932f752`，上游 `7a94c170`，整理至 `6a4b0faf`）**：
  - 移入出向隧道（重命名为 `wafred-tunnel`）、Amazon Route 53 DNS-01 签发、ASN 流量分析、站点自签证书续期、请求体截断与共享 IP 规则修复，并完成全部自有 crate 与协议标识向 `wafred-*` / `/_wafred/*` / `__wafred_clearance` / `x-wafred-*` 的迁移收尾。
- **PingWAF `v0.33.3` → `v0.33.27`（2026-12-05，WAFred 1.0.8，同步分支 `codex/pingwaf-sync-v0.33.27`；上游 `bd5e0269`）**：
  - 纳入上游 168 个提交，包含命名 IP 组与表达式引用、Agent 标签和定向站点下发、后量子 TLS 策略及握手姿态探测、转发头策略、路由错误页、Telegram 通知、响应压缩、图片优化和 Hurricane Electric DNS-01。
  - 保留 WAFred 的彩虹 DNS、全局策略继承、路径限制、端口池和部署定制；将上游新增的 12 个数据库迁移编号调整为 `114`–`125`，避免覆盖现有迁移，并统一修正新增安装器、CLI、Agent 注册、默认响应头和 crate 引用中的 PingWAF 命名。

### B. 同步 `pingap-upstream`（代理底座安全修复，按需人工移植）

1. 配置并抓取 pingap 技术上游（本地 remote 名为 `pingap-upstream`）：
   `git remote add pingap-upstream https://github.com/vicanso/pingap.git`，
   `git fetch pingap-upstream`，然后定位相关修复：
   `git log pingap-upstream/master --oneline -- <pingap-xxx>/`
2. 评估该修复对本仓库仍适用（上游与本项目已分化的部分需人工裁决），`git cherry-pick` 或手工移植到对应 `pingap-*` crate。
3. 搬运后必须跑全量门禁：`./scripts/check-brand.sh`、`make lint`、`make test`，涉及 TLS 的改动另跑 `make lint-rustls` / `make test-rustls`。
4. 在 CHANGELOG 记录来源（上游 commit hash）与适配说明。

同步频率：无固定周期；遇到上游安全修复或本仓库依赖的上游缺陷被修复时执行。**不要**将 `pingap-upstream/main` 直接 merge 进 `main`——两个项目无共同 git 祖先且产品语义已分叉。

### 已移植：`oidc` 插件（2026-10）

- **来源**：上游 `pingap-plugin/src/oidc.rs`，逐字搬自 commit
  [`77ba8bfebe658827a7bff92acfd05068eb8bb954`](https://github.com/vicanso/pingap/commit/77ba8bfebe658827a7bff92acfd05068eb8bb954)（"feat: add DNS SRV discovery, RSA+ECDSA certificate pairs, OCSP stapling and the oidc plugin"，2026-10-09）。本仓库硬分叉此前缺失该插件——上游 `pingap-plugin/src/` 共 34 个文件，本地原有 31 个。`oidc` 已移植（见下）；2026-12 又移植了 `maintenance` 与 `uri_block`；仍缺 `hmac_auth.rs`、`bandwidth_limit.rs`、`ja4_restriction.rs`、`mirror.rs`、`request_headers.rs`（5 个）。
- **随之补齐的上游共享符号**：`pingap-plugin/src/jwt.rs` 的 `ClaimMap` / `claim_header_value` / `strip_claim_headers` / `parse_claims_to_headers` 与 `JwksSource::new` / `verify_with`；`pingap-core/src/http_header.rs` 的 `protect_from_connection_header`；`pingap-util/src/crypto.rs` 的 `seal` / `unseal`；`pingap-core/src/ctx.rs` 的 `Features::original_uri`（及 `pingap-proxy/src/server.rs` 的设置点——location 改写时保留浏览器原始路径，否则站点配 rewrite 后 OIDC 回调路径失配）。
- **本地适配点（并非与上游完全一致）**：
  1. `Oidc::new` 的日志不打印 params——上游用 `pingap_config::masked_toml` 脱敏，本地未移植其 420 行的 `secrets.rs`，改为只记 `issuer` / `client_id`（两个 secret 绝不写日志）。
  2. 上游测试用 `JwksSource::with_ec_key`（本地无此方法），测试改为起本地 JWKS HTTP 服务、走真实 fetch 路径。
  3. 上游的 `original_uri` 本地原先缺失，本次一并移植（见上）。
  4. 新增上游没有的能力：登录失败与 IdP 不可达的**安全事件上报**（`site.oidc_login_failed` / `site.oidc_idp_unavailable`，经 `wafred-agent` 的 `SecurityEvent` 通道）及控制面告警桥接（通知开关 `notify_site_oidc_auth`）。

### 已移植：`fd6fe1a3` 访问控制缺口（2026-12）

- **来源**：上游 `fd6fe1a3`（2026-10-05，"fix: close three access control gaps"）。
- **内容**：location 按归一化路径匹配（`/%61dmin`、`//admin`、`/public/../admin` 不再绕过 `/admin` 的插件）；`PURGE` 与 `maintenance` 白名单使用 `ensure_verified_client_ip`（未配置 `basic.trusted_proxies` 时只看对端地址）；geo 查询对 IPv4-mapped 地址归一化，不可解析的客户端地址按“未知国家”处理。
- **适配**：fork 没有 `parse_forwarded_ip`，对应路径 `forwarded_client_ip` 已经归一化；per-site `ProxyTrust` 与全局 `basic.trusted_proxies` 的优先级在 cache/maintenance 文档中说明；`uri_block` 保留自己的 `normalized_path`（额外把 `\` 当 `/`、去掉 `;parameters`），不直接复用 core 版本。
- **验证**：`cargo test -p pingap-core -p pingap-location -p pingap-proxy -p pingap-plugin`、`cargo test -p pingap-plugin --features geo geo_restriction`、`cargo fmt --all -- --check`、对应 crate 的 clippy `-D warnings`。

### 待移植：上游其余 5 个插件（2026-12 更新）

上游 `pingap-plugin/src/` 现有 34 个文件；本仓库已移植 `oidc`、`maintenance`、`uri_block`，下列 5 个仍缺失。`maintenance` 与 `uri_block` 于 2026-12 移植，代码在 `pingap-plugin/src/{maintenance,uri_block}.rs`，含 EN/ZH 文档与单测。特性描述取自上游 `pingap-plugin/docs/<name>.md` 与 `src/<name>.rs`（上游 `main` 分支，2026-10-23 核对）。**注意 `waf.rs` / `rewrite.rs` / `challenge.rs` / `bot_dns.rs` / `host_cache.rs` 是本仓库自有改造，不在上游清单内，勿混淆。**

| 插件 | 阶段 | 定位与核心特性 | 配置键 | 对 WAFred 的价值 |
|---|---|---|---|---|
| `hmac_auth` | `request` | **HTTP Signatures（draft-cavage）请求签名**：签名覆盖 method/path/query + 配置指定的头 + 可选 body，因此**签名不可重放到另一路径或另一 body**（区别于本仓库已有的 `combined_auth`：那个只签「密钥+时间」，有效期内可用于任意请求）。`validate_body` 用 `Content-Digest`/`Digest` 校验 body，要求 `Content-Length`（无长度 → 411），在最后一片**送往上游之前**比对，签名不符则 401 且上游只拿到头、拿不到完整 body | `keys`（`key_id:secret`，必填）、`signed_headers`（默认 `["host","date"]`，`date` 可由 `x-date` 满足）、`clock_skew`（默认 `5m`，≥1s）、`validate_body`（默认 false）、`hide_credentials`（默认 false） | **中**：给机器对机器 API 提供防重放签名鉴权；`hmac-sha256` 依赖本地已有。与 WAF 无耦合 |
| `bandwidth_limit` | `request` | **出向带宽限速**：只声明速率，实际节流在写 body 处（proxy 转发上游/缓存响应时，在 `sub_filter` 之后、压缩之前；`directory` 流式发文件时由该插件节流）。按「已发送字节/已耗时」计算等待，**客户端自身读取慢不会二次减速**，空闲时间也不累积。header 从不被延迟 | `rate`（如 `"1mb"`，必填 >0）、`after`（默认 0，前 N 字节不限速）、`path`（正则，可选） | **中**：大文件站点防单客户端占满带宽。**需先移植上游 `Ctx::features.body_pace` 与 `BodyPace`（本地缺失）** |
| `ja4_restriction` | `request` | **按 JA4 TLS 指纹做 allow/deny**：按客户端 TLS 栈特征而非 `User-Agent` 判定（脚本自称 Chrome 但握手指纹暴露真实库）。指纹形如 `t13d1516h2_8daaf6152771_e5627efa2ab1`，模式为**非锚定**正则 | `ja4_list`（正则数组，必填）、`type`（`allow`/`deny`，默认 `allow`）、`message`（默认 `Request is forbidden`）、`dry_run`（默认 false） | **中低**：强鉴别手段，但**要求 server 开 `ja4 = true`**，而本地**完全没有 JA4 计算**（上游 `pingap-proxy` 的 JA4 能力本地缺失），移植成本高 |
| `mirror` | `request` / `proxy_upstream` | **流量镜像（影子流量）**：把请求复制一份异步发到 `target`，**不影响主响应**。支持按 `percentage` 抽样、按 `methods` 过滤、body 上限 `max_body_size`、并发上限 `max_inflight`（默认 100）、`timeout`（默认 5s，不跟随重定向）。`compare = true` 时**比对镜像与上游的状态码**，不一致则计数并记日志——这是灰度/重构验证的核心手段。带 `x-pingap-mirror` 头的请求不再镜像，防两个代理互相镜像成环 | `target`（http/https URL，必填，禁 query）、`host`、`percentage`（默认 100，0–100）、`methods`、`max_body_size`（默认 0）、`timeout`（默认 5s）、`max_inflight`（默认 100）、`compare`（默认 false）、`step`（`request`/`proxy_upstream`） | **高**：规则上线前用真实流量做影子比对，与 WAF 规则验证天然契合。**需移植上游 `HandleRequestBody`、`LineBudget`（本地缺失；`ensure_client_ip` 本地已有）** |
| `request_headers` | `request` / `proxy_upstream` | **请求头增删改重命名**（`response_headers` 的反向版）：`add`/`remove`/`set`/`set_not_exists`/`rename` 五类操作，**执行顺序固定**（add → remove → set → set_not_exists → rename），与声明顺序无关。支持**动态变量**：`$hostname`/`$host`/`$scheme`/`$remote_addr`/`$client_ip`/`$forwarded_*`/`$ja4`/`$tls_client_*`/`$proxy_add_x_forwarded_for`/`$http_<name>`/`$<ENV>`/`:<ctx-key>`。拒绝为 `Content-Length`/`Transfer-Encoding`/`Host` 设规则（框架头与 HTTP/2 authority 重写语义） | `add_headers`、`set_headers`、`set_headers_not_exists`、`remove_headers`、`rename_headers`、`step`（默认 `request`） | **高**：比 location 的 `proxy_set_headers` 能力更强（能删、能改名、能条件设置），且与 OIDC 注入的 claim 头配合紧密。**框架层无缺失**（`convert_header_value`、`protect_from_connection_header`、`get_step_conf_in` 本地均有），但**变量支持缺 6 个**：本地 `convert_header_value` 只有 `$hostname`/`$host`/`$scheme`/`$remote_addr`/`$remote_port`/`$server_addr`/`$server_port`/`$proxy_add_x_forwarded_for`/`$upstream_addr`/`$http_*`/`$ENV`/`:<ctx>`，**没有** `$client_ip`、`$forwarded_proto`、`$forwarded_port`、`$forwarded_host`、`$ja4`、`$tls_client_*`；其中后两个还分别依赖 JA4 与客户端证书能力 |

**移植成本提示**：上表「价值」列中标注的缺失符号是隐藏成本，与插件本体无关——`Ctx::features.body_pace` + `BodyPace`（`bandwidth_limit`）、JA4 计算（`ja4_restriction`）、`HandleRequestBody` + `LineBudget`（`mirror`）、6 个头变量（`request_headers`）。

按移植成本分档（由低到高，仅剩 5 个）：
1. **中，需补少量共享能力**：`request_headers`（6 个头变量）、`mirror`（`HandleRequestBody` + `LineBudget` 两个类型）。
2. **高，需先补基础设施**：`bandwidth_limit`（body 限速需 `Ctx::features.body_pace` 且要改 `pingap-proxy` 的 body 写出路径）、`ja4_restriction`（本地完全没有 JA4 指纹计算）、`hmac_auth`（`validate_body` 需在 body 送往上游前逐片校验，属请求路径改造）。

**移植时的通用注意**：
- 本地 `Plugin` trait 的方法名是 `handle_request` / `handle_response`（不是上游旧文档里的 `request_filter`）；`PluginStep` 是插件自己的字段，trait 上**没有** `plugin_step()`。
- `pingap-config` 的 `PluginCategory` 枚举**当前止于 `Challenge`**（`pingap-config/src/common.rs:103`）——`oidc` 插件没有加变体，它靠 `PluginConf` 的 `category` 字符串注册，所以新插件**未必需要**动这个枚举；只有在需要类型化引用时才加。
- `register_plugin!` 与 `PluginConf` 读取 helper 列表见 `pingap-plugin/src/lib.rs`；插件文档模板见 `pingap-plugin/docs/oidc.md`（英文）与 `docs/zh/plugins/oidc.md`（中文）。

## 构建与发布中的边界

- **对外发布物为 `wafred`**：`release.yml` 只发布 WAFred 二进制和归档，`install.sh` 只安装 `wafred`；systemd 单元名为 `wafred.service`；Docker 镜像为 `ghcr.io/oyport/wafred`。
- `pingap` bin 是上游兼容模式入口（读取上游风格的 `pingap.toml` 配置、复用 pingap-mode 管理页），**不随 release 发布**，仅用于本地兼容验证；`pingap.service` 已删除，勿再引入。
- 根 Cargo package、WAFred 自有 crate 和唯一产品命令分别使用 `wafred` / `wafred-*`。旧 `pingwaf` 命令、`PINGWAF_*` 环境变量、目录与数据库标识、规则 ID、`/_pingwaf/*` 内置端点、`__pingwaf_clearance` Cookie 及 PingWAF 协议头均不作为兼容入口；对应产品标识已迁移至 WAFred 命名空间。现有 PingWAF 部署不会自动迁移，需按发布说明手动迁移。继承自 PingAP 的 `pingap-*` 代理 crate 和兼容入口属于技术底座，不作为 WAFred 产品品牌。
- 推荐配置双上游只读 remote：`pingwaf-upstream`（`https://github.com/shuaiZend/PingWAF.git`）与 `pingap-upstream`（`https://github.com/vicanso/pingap.git`）；目标推送 remote `origin` 指向 `oyport/wafred`。

## 测试归属

CI 的 `cargo test --workspace` 与 `make test` **同时覆盖**两边，不按归属拆分运行——代理栈与 WAF 在同一请求链上（`pingap-proxy` → `pingap-plugin/waf.rs` → `wafred-waf`），拆分运行会造成集成盲区。归属仅用于定位：

| 改动落在 | 主要验证 | 说明 |
|---|---|---|
| `wafred-*`、`web/` | `cargo test -p <crate>` + 前端 `tsc -b` / `vitest run` | WAF/控制面/数据面逻辑，WAFred 自有 Cargo 包名使用 `wafred-*` |
| `pingap-*` | `cargo test -p <crate>` + `make test`（链路集成） | 代理栈行为，注意与 WAF 插件的交互 |
| 请求链 / TLS / 发布物 | `make test` + `make lint-rustls` + `make test-rustls` | 双 TLS 后端与端到端链路 |

见 [CONTRIBUTING.md](./CONTRIBUTING.md) 的测试章节与 [CLAUDE.md](./CLAUDE.md) 的 Architecture 一节（含完整 crate 依赖链）。
