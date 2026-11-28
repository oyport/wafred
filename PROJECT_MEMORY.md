# PROJECT_MEMORY.md — WAFred 项目维护记忆与交接手册

> 本文档是 WAFred 仓库的长期维护记忆（Tech Lead / Maintainer 交接真源）。
> 盘点与固化基线：2026-11-28，工作区版本 `1.0.7`，基准提交 `6a4b0faf`（清理与修复落地至阶段 3 末提交 `f5ae96b0`）。

---

## 1. 项目定位与血缘

- **产品定位**：WAFred 是一个基于 Rust + Cloudflare Pingora 的**分布式、集中管控 Web 应用防火墙（WAF）**，由控制面（Axum REST API + tonic gRPC + SeaORM/PostgreSQL + 内嵌 React 控制台）、边缘数据面 Agent（gRPC 双向流规则热更新 + 崩溃安全本地快照 + 代理检测链）与内网出向隧道连接器组成。
- **代码血缘（四层链条）**：
  ```text
  Cloudflare Pingora (0.9.1, crates.io)
      └── vicanso/pingap (硬分叉的 19 个 pingap-* 代理底座 crate，无共同 git 祖先)
              └── shuaiZend/PingWAF (Apache-2.0 WAF 产品基线)
                      └── oyport/wafred (独立维护、独立品牌的 WAFred 项目)
  ```
- **双上游同步策略**（详见 [UPSTREAM.md](./UPSTREAM.md) 与 [docs/upstream-sync.md](./docs/upstream-sync.md)）：
  1. **`pingwaf-upstream`**（`https://github.com/shuaiZend/PingWAF.git`）：**持续跟进同步**新功能、规则增强与安全修复；截至目前已完成两轮同步——`v0.32.17 → v0.32.31`（合并提交 `7b50c618`）与 `v0.32.31 → v0.33.3`（合并提交 `e932f752`，整理至 `6a4b0faf`）。
  2. **`pingap-upstream`**（`https://github.com/vicanso/pingap.git`）：**按需人工移植**代理层安全修复与高价值插件（当前 `pingap-*` 内容最接近 `pingap v0.15.0`，禁止直接 `git merge`）。
- **品牌边界（不可逾越红线）**：
  - **WAFred 产品面**（必须保持 WAFred 独立品牌，绝不回退为 `pingwaf`）：产品名、仓库 `oyport/wafred`、官网 `waf.red`、可执行文件 `wafred`/`wafred-agent`/`wafred-tunnel`、8 个自有 `wafred-*` crate、镜像 `ghcr.io/oyport/wafred`、默认路径 `/etc/wafred` 与 `/var/lib/wafred`、systemd `wafred.service`、环境变量 `WAFRED_*`、内置路由 `/_wafred/*`、Cookie `__wafred_clearance`、HTTP 头 `x-wafred-*`/`X-WAFred-*`、托管规则 ID `WAFRED-*`、独立版本号 `1.0.x`。
  - **技术底座 / 兼容层**（明确允许保留 `pingap` 标识）：19 个 `pingap-*` crate、`pingap` 本地兼容入口（不随 release 发布）、`PINGAP_*` 兼容环境变量、`X-Pingap-EType`、`~/.pingap/acme`、`pingap::acme` 日志 target。
  - **合法归属区**（必须保留对 PingWAF / pingap / Pingora 的署名，绝不删除）：`LICENSE`、`NOTICE`、`.mailmap`、140 个 `.rs` 源码版权头、`Cargo.toml` Debian copyright、`CHANGELOG.md` 历史段落、`UPSTREAM.md`、`README*.md` 致谢、`SettingsPage.tsx` 的来源链接及历史基准对比表。

---

## 2. 架构总览

### 2.1 仓库与模块划分（28 个 Cargo 包 + 3 个前端/测试子工程）

| 层级 | 目录 / 包 | 职责说明 |
|---|---|---|
| **根二进制装配** | `src/`（根包 `wafred`） | `src/main.rs`（`wafred` / `pingap` 入口）、`src/edge_main.rs`（`wafred-agent` 纯边缘入口，需 `--features edge`）、`src/cli.rs`（CLI & `WAFRED_*` 解析）、`src/wafred.rs`（控制面模型 → `PingapConfig` 翻译与代理编排）、`src/admin.rs`（运维子命令）、`src/bin/generate-mermaid.rs`（依赖图生成） |
| **控制面** | `wafred-server`（280 `.rs`） | Axum REST API（277 条路由，受 `docs/api.md` 门禁约束）、tonic gRPC 控制面服务、SeaORM/PostgreSQL（append-only 迁移在 `src/migration/`）、PKI/ACME/站点自签证书续期、配置版本快照与加密备份、通知（SMTP/Webhook）、AI 助手、MCP、ASN/GeoIP、通过 `rust-embed` 内嵌 `web/dist` |
| **协议真源** | `wafred-proto` | `proto/control_plane.proto`（`package wafred;`）与 `build.rs`（需 `protoc >= 3.15` 生成 tonic/prost 代码） |
| **数据面 Agent** | `wafred-agent` | gRPC 客户端、心跳/日志/指标/证书事件上报、崩溃安全本地规则缓存（`persist::write_atomic` + CRC32 校验 + `sites.json.bak` 回滚）、受认证保护的自升级 |
| **WAF 引擎** | `wafred-waf` | 请求归一化（`normalize/`）→ 签名检测（`rules/`，libinjection/Aho-Corasick）→ 表达式求值（`engine/`，Rhai）→ 异常评分（`score/`） |
| **质询与防爬** | `wafred-challenge` | JS/PoW 挑战页生成、浏览器指纹（`window.__wafred_fingerprint`）、Host 绑定通行 Cookie（`__wafred_clearance`）、自适应难度与频率限制 |
| **出向隧道** | `wafred-tunnel` | 含独立二进制 `wafred-tunnel`（`connector` feature）；基于 `yamux` + `rustls` + Ed25519 会话令牌，让 NAT 后源站免入站端口接入边缘数据面 |
| **观测与系统** | `wafred-profiler`、`wafred-system` | 运行时阶段耗时与内存归因；Linux cgroup CPU/内存限额感知与内存守护 |
| **代理底座（19 个）** | `pingap-{acme,cache,certificate,config,core,discovery,health,imageoptim,location,logger,otel,performance,plugin,proxy,pyroscope,sentry,upstream,util,webhook}` | 反向代理生命周期、TLS（`openssl` / `tls-rustls` 互斥）、ACME（含彩虹 DNS 与 Route 53）、边缘缓存、健康检查及 ~32 个插件（其中 `pingap-plugin/src/waf.rs`、`challenge.rs`、`visitor_auth.rs`、`rewrite.rs`、`bot_dns.rs`、`host_cache.rs` 为 WAF 深度改造模块） |
| **控制面前端** | `web/`（`wafred-web`） | React 19 + Vite 8 + TypeScript 5.9 + Tailwind 4 + TanStack Query 5 + Vitest 5，三语 i18n（en/ja/zh）；构建产物 `web/dist/` 编译期嵌入 `wafred-server` |
| **官方门户** | `site/`（`wafred-site`） | Astro 5 多语静态门户（5 语：en/zh/es/fr/ja），部署于 Cloudflare Workers（`waf.red`） |
| **测试与基准** | `e2e/`、`benches/`、`tools/waf-bench/`、`results/` | Playwright E2E（11 个 spec）、Criterion 基准（`benches/bench.rs`）、blazehttp Python 回放压测工具及历史汇总 |

### 2.2 关键数据流

1. **控制面下发与热更新**：
   `Web 控制台 / REST API` → `wafred-server` 写 PostgreSQL & 触发 `notify_all_config_changed` → gRPC `SyncRules` 推送 `RuleBundle` → `wafred-agent` 原子落盘快照（`cache/`）并经 `arc-swap` 热替换内存规则 → `src/wafred.rs` 翻译为 `PingapConfig` 并重载 `upstreams / locations / certificates / plugins`。
2. **数据面请求链**（`pingap-proxy/src/server.rs`）：
   `early_request_filter`（`waf.rs` 检查链 + `/_wafred/challenge/verify` + 访客认证）→ `request_filter`（限流/路由/缓存/OIDC）→ `proxy_upstream_filter` → `upstream_request_filter`（直连或经 `wafred-tunnel` 转发）→ `upstream_response_filter`（响应头/压缩/替换）→ `logging`（异步访问日志与安全事件经 `ShipLogs` / `ShipMetrics` 回传控制面）。

### 2.3 配置加载顺序

- **WAFred 模式**（`wafred all-in-one | server | agent`）：
  `代码默认值` < `配置文件（--config / WAFRED_CONFIG，如 /etc/wafred/wafred.toml）` < `WAFRED_* 环境变量` < `CLI 命令行参数`（右侧优先级更高；控制面下发的心跳间隔与站点策略同步后覆盖 Agent 本地兜底值）。
- **Pingap 兼容模式**（`wafred -c <path>` 或 `pingap -c <path>`）：
  支持 TOML / HCL / KDL 与 `file://` / `etcd://` 后端，由 `src/main.rs::parse_arguments()` 叠加 `PINGAP_*` 环境变量。

---

## 3. 构建 / 测试 / 发布手册

### 3.1 环境前置要求

- **Rust**：MSRV `1.96.0`（Edition 2024），系统依赖：`protobuf-compiler` (`protoc >= 3.15`)、`libprotobuf-dev`、`cmake`、`libclang-dev`、`pkg-config`、`libssl-dev`、`nasm`。
- **Node.js**：`web/` 要求 `Node >= 26.12.1`（CI 锁定 `26.13.1` + `npm@11.20.0`）；`site/` 要求 `Node >= 22`。
- **本地 Linux 开发机（`192.168.6.64`，Debian 13 amd64）说明**：
  - 预装工具链路径：
    ```bash
    export CARGO_HOME=/opt/wafred-build/cargo
    export RUSTUP_HOME=/opt/wafred-build/rustup
    export PROTOC=/usr/bin/protoc
    export PATH="/opt/wafred-build/cargo/bin:/opt/wafred-build/node-26.13.1/bin:/usr/local/bin:/usr/bin:/bin"
    ```
  - **磁盘注意**：当前 `/` 分区（19 GB）使用率 95%（仅余 ~950 MB），`/tmp` 为 3.9 GB 内存盘（tmpfs）。在该机器上跑测试建议先清理 `/opt/wafred-build/` 历史归档，或使用 `CARGO_TARGET_DIR=/tmp/wafred-target CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0` 并在完成后清理 `/tmp/wafred-target`。

### 3.2 日常开发与门禁命令（可直接复制）

```bash
# 1. 文档、API 路由与品牌守卫（纯离线静态检查，秒级完成）
make check-docs                 # 依次执行 check-api-docs + check-brand + check-docs-prompts.sh
./scripts/check-brand.sh        # 单独运行品牌、许可与 Dockerfile 成员齐备检查
bash ./scripts/test-install-mirrors.sh

# 2. Rust 编译与 Lint（优先走 make，触发 20 GB target/ 磁盘护栏）
mkdir -p web/dist               # 未先构建前端时，rust-embed 需要该目录存在
make fmt                        # cargo fmt --all
make check                      # cargo check --features=full --all-targets
make lint                       # typos + clippy(full) + clippy(wafred-agent, edge)
make lint-rustls                # rustls 后端 clippy + pingap-plugin(geo)

# 3. Rust 单元测试（OpenSSL 与 rustls 双后端）
make test                       # cargo test --workspace --features=full
make test-rustls                # cargo test --workspace --no-default-features --features=tls-rustls,full
cargo test --locked -p wafred-waf          # 单 crate 快速验证
cargo test --locked --workspace --features full --doc

# 数据库迁移与模型一致性门禁（发版前必跑，需临时 PostgreSQL）
WAFRED_TEST_DB_URL=postgres://wafred:wafred@127.0.0.1:5432/wafred_test \
  cargo test -p wafred-server --test schema_matches_models -- --ignored

# 4. 控制面前端 (web/)
make build-web                  # cd web && npm ci && npm run build && cp -rf dist ../
cd web && npm ci && npm run lint && npm test && npm run build

# 5. 官方门户 (site/)
cd site && npm ci && npm run verify   # content contract + astro check + build + link check

# 6. 发布产物构建（Linux）
make release-full               # target/release/wafred (--features full)
make release-agent              # target/release/wafred-agent (--features tracing,edge)
make release-tunnel             # target/release/wafred-tunnel (-p wafred-tunnel)
make release-rustls-full        # 无 OpenSSL 依赖的 rustls 构建
```

> **重要陷阱**：严禁对根工作区使用 `--all-features`！`openssl` 与 `tls-rustls` 是互斥 TLS 后端，同时开启会触发 `compile_error!`。

### 3.3 发版流程

1. 升级版本号（同步修改 `[workspace.package]` 与 19 个 `pingap-*` 依赖版本及 `Cargo.lock`）：
   ```bash
   make bump V=1.0.8            # 或 make bump-patch / make bump-minor
   make check-version
   ```
2. 针对临时 PostgreSQL 跑通 `schema_matches_models` 门禁。
3. **手工撰写** `CHANGELOG.md` 对应 `## [WAFred X.Y.Z] - YYYY-MM-DD` 章节（切勿自动生成覆盖）。
4. 运行发版前检查：
   ```bash
   make version
   make check-docs
   make lint && make test
   ```
5. 提交并打 tag 推送（仅推送 `v*` tag 会触发 `.github/workflows/release.yml`）：
   ```bash
   git tag v1.0.8 && git push origin main v1.0.8
   ```
   `release.yml` 自动构建 Linux `amd64`/`arm64` 的 `wafred`、`wafred-agent`、`wafred-tunnel`（`.tar.xz` / `.tar.gz` / `.sha256`）、SPDX SBOM（`.spdx.json`）、SLSA 构建证明，并发布多架构镜像 `ghcr.io/oyport/wafred:{<ver>,<major.minor>,latest}`。

---

## 4. 上游同步 SOP（双上游策略）

### 4.1 初始化双上游只读 Remote（一次性）

```bash
git remote add pingwaf-upstream https://github.com/shuaiZend/PingWAF.git
git remote set-url --push pingwaf-upstream DISABLED

git remote add pingap-upstream https://github.com/vicanso/pingap.git
git remote set-url --push pingap-upstream DISABLED
```

### 4.2 同步 `pingwaf-upstream`（持续同步新功能）

1. **拉取并新建同步分支**：
   ```bash
   git fetch pingwaf-upstream --tags
   git checkout -b sync/pingwaf-<tag> main
   git log --oneline e932f752^2..pingwaf-upstream/<tag>   # 查看自 v0.33.3 以来的增量提交
   ```
2. **合并或分批移植**：
   - 使用 `git merge --no-commit --no-ff pingwaf-upstream/<tag>`（或按功能 `cherry-pick`），**绝不无审查地自动接受 theirs**。
3. **冲突裁决与防回退规则（5 条铁律）**：
   - **品牌与命名空间**：任何 crate 名（`pingwaf-*` → `wafred-*`）、命令、环境变量（`PINGWAF_*` → `WAFRED_*`）、路由（`/_pingwaf/*` → `/_wafred/*`）、Cookie（`__pingwaf_clearance` → `__wafred_clearance`）、Header（`x-pingwaf-*` → `x-wafred-*`）、规则 ID（`PINGWAF-*` → `WAFRED-*`）、镜像（`ghcr.io/oyport/wafred`）、仓库链接（`github.com/oyport/wafred`）一律以 WAFred 为准。
   - **数据库迁移**：迁移只增不改（append-only）。若上游新增迁移编号与本地冲突，改用新编号并验证 `schema_matches_models`。
   - **WAFred 独有能力保护**：合并时务必核对不被覆盖的自研特性——站点路径限制与周时段、彩虹 DNS、每 Host 自定义端口池（`7000–7777`）、安装器 GitHub/OCI 镜像参数、`mimalloc` 64 MiB arena / 禁用 THP 默认值、x86-64 无 AVX 编译基线。
   - **新增 Workspace Crate 同步**：若上游新增成员 crate，必须同步更新 `Cargo.toml`、`Dockerfile`、`Dockerfile.perf`、`.github/workflows/release.yml` 与 `UPSTREAM.md`。
   - **法律与许可文件保护**：禁止覆盖/削弱 `LICENSE`、`NOTICE`、`CLA.md` 及源码版权头。
4. **同步后强制验收**：
   ```bash
   ./scripts/check-brand.sh       # 品牌、许可、错链、残图、Dockerfile 成员齐备 5 项校验
   make check-docs                # API 路由 + 文档链接 + TOML 语法
   make fmt && make lint && make test
   make lint-rustls && make test-rustls
   (cd web && npm ci && npm run lint && npm test && npm run build)
   (cd site && npm ci && npm run verify)
   ```
5. **记录**：在 `UPSTREAM.md` 的「已同步记录」与 `CHANGELOG.md` 中登记上游 tag/commit 与本地合并 commit。

### 4.3 同步 `pingap-upstream`（按需移植代理层修复）

- 遵循 [docs/upstream-sync.md](./docs/upstream-sync.md) 流程，用独立引用空间抓取标签避免与本地 `v1.0.x` 冲突：
  ```bash
  git fetch pingap-upstream '+refs/tags/v0.*:refs/upstream-tags/v0.*'
  git log --oneline refs/upstream-tags/v0.15.0..pingap-upstream/main -- 'pingap-*'
  ```
- 仅挑选 P0/P1 安全与稳定性修复手工移植到对应 `pingap-*` crate，连同上游单测 + 本地回归测试一并提交，禁止 `git merge pingap-upstream/main`。

---

## 5. 品牌规范与落点速查

| 品牌要素 | 标准值 | 关键落点文件 |
|---|---|---|
| 产品名 / 仓库 / 官网 / 邮箱 | `WAFred` / `oyport/wafred` / `https://waf.red` / `security@waf.red` | `Cargo.toml`, `README*.md`, `SECURITY.md`, `CLA.md`, `site/wrangler.toml`, `site/src/content/docs/*/security.md` |
| 可执行文件名 | `wafred`（默认）、`wafred-agent`、`wafred-tunnel` | `Cargo.toml`, `wafred-tunnel/Cargo.toml`, `src/cli.rs`, `src/edge_main.rs` |
| 包名 / gRPC 命名空间 | `wafred`, `wafred-{server,proto,agent,waf,challenge,profiler,system,tunnel}`, `package wafred;` | `Cargo.toml`, `wafred-*/Cargo.toml`, `wafred-proto/proto/control_plane.proto` |
| 镜像与发布归档 | `ghcr.io/oyport/wafred`；`wafred[-agent\|-tunnel]-linux-{amd64,arm64}.tar.{xz,gz}` | `.github/workflows/{ci,release,release-perf}.yml`, `docker-compose.yml`, `install.sh`, `deploy/compose/install.sh` |
| 默认路径 / 用户 / 服务 / DB | `/etc/wafred`, `/var/lib/wafred`, `wafred:wafred`, `wafred.service`, `postgres://wafred:wafred@.../wafred`, `admin@wafred.local` | `wafred.toml`, `wafred.service`, `Dockerfile*`, `docker-compose.yml`, `src/cli.rs`, `wafred-server/src/{asn,lib}.rs` |
| 环境变量前缀 | `WAFRED_*` | `src/cli.rs`, `docker-compose.yml`, `install.sh`, `wafred.toml` |
| HTTP 头 / Cookie / 路由 / 规则 ID | `x-wafred-mitigated`, `X-WAFred-Ray`, `X-WAFred-Token`, `x-wafred-version`, `x-wafred-sha256`; `__wafred_clearance`, `window.__wafred_fingerprint`; `/_wafred/*`; `WAFRED-*` | `pingap-plugin/src/{waf,challenge,visitor_auth}.rs`, `wafred-challenge/src/`, `wafred-server/src/{api/upgrade,notify/webhook}.rs`, `web/src/` |
| 出向 User-Agent | `WAFred/monitoring`, `WAFred/notifications`, `WAFred/<version>` | `wafred-server/src/{monitoring,notify/webhook,subscription}.rs` |
| Tracing Log Target | `wafred::wafred`, `wafred::tunnel` | `src/wafred.rs`, `wafred-tunnel/src/` |
| 版本号方案 | 独立 SemVer `1.0.x`（当前 `1.0.7`），由 `scripts/bump-version.sh` 统一维护 | `Cargo.toml`, `src/version.rs`, `CHANGELOG.md`, `web/package.json` |
| 品牌视觉资源 | 红盾 "W" SVG（`#d8324f`）与 WAFred OG 图 | `web/public/favicon.svg`, `site/public/{favicon.svg,apple-touch-icon.png,og.svg,og.png}`, `asset/readme-{architecture,effectiveness}.svg` |

---

## 6. 许可证合规要点（Apache License 2.0）

1. **不可触碰的合规资产**：
   - [LICENSE](./LICENSE)：Apache-2.0 全文 + `Copyright 2024-2026 The PingWAF Authors` + `Copyright 2026 WAFred contributors`。
   - [NOTICE](./NOTICE)：标明源自 `shuaiZend/PingWAF`、保留原版权署名、声明与原维护者/Cloudflare/pingap 无隶属或背书关系（满足 Apache-2.0 第 4(d) & 第 6 条）。
   - **源码版权头**：全库 140 个 `.rs` 文件保留原始作者头（`Tree xie` 139 处、`Zsombor Gegesy` 1 处），禁止批量剥离或覆盖（满足 Apache-2.0 第 4(c) 条）。
   - [.mailmap](./.mailmap) 与 `Cargo.toml` Debian `copyright` 字段：维持历史作者署名完整。
2. **每次改动 / 引入依赖必查项**：
   - 新增 crate 必须在 `Cargo.toml` 声明 `license = "Apache-2.0"`。
   - 修改上游文件时遵循 Apache-2.0 第 4(b) 条，通过 git 历史与 `CHANGELOG.md` 清晰记录变更；不要删除原版权声明。
   - **依赖许可红线**：禁止引入与 Apache-2.0 不兼容的强传染许可依赖（如 GPL-2.0-only、GPL-3.0、AGPL-3.0 等）或闭源二进制片段。
   - 发布产物（tarball 与 Debian 包）必须随附 `LICENSE` 与 `NOTICE`（当前 `release.yml` 已打包 `LICENSE`，后续建议一并打入 `NOTICE`）并产出 SPDX SBOM（`.spdx.json`）。
   - 外部 PR 贡献者签署更新后的 WAFred [CLA.md](./CLA.md)。

---

## 7. 清理与修复记录（2026-11-28）

### 7.1 已执行提交清单（均位于 `main`，基准 `6a4b0faf`，全部可独立回滚）

| 提交号 | 类别 | 已删 / 修改文件 | 依据与理由 | 验证结果（`192.168.6.64`） |
|---|---|---|---|---|
| `26265d21` | A 级清理 | 删 `.github/assets/social-preview.png` (655 KB)、`icons/pingap-1024.png` (1.20 MB)、`icons/pingap-256.png` (73 KB)、`asset/pingap-logo.png` (67 KB) | 实测为 PingWAF/Pingap 上游品牌图，全库零引用，无版权头，释放 ~2.0 MB | `check-docs-prompts.sh`、`check-api-docs.py`、`test-install-mirrors.sh`、`cargo check --all-targets` 通过 |
| `a350c1df` | B 级清理（B1/B2/B3/B5） | 删 `.typos.toml`、`publish.sh`、`entrypoint.sh`、`cliff.toml`；同步更新 `.dockerignore`、`CLAUDE.md`、`CONTRIBUTING.md` | `.typos.toml` 被 `typos.toml` 遮蔽；`publish.sh` 仅发布 `pingap-*` 至 crates.io；`entrypoint.sh` 零引用；`cliff.toml` 明文禁用 | `check-docs-prompts.sh`、`check-api-docs.py`、`cargo check --all-targets` 通过 |
| `05d20f91` | B 级清理（B6） | 删 `hooks/pre-commit`；整合 `Makefile` `hooks` 目标指向 `scripts/hooks/pre-commit`；更新 `.gitattributes` 追加 `scripts/hooks/* text eol=lf` | 消除双套 pre-commit 冲突并修复 Windows CRLF 导致 Linux `bash -n` 失败的问题 | `bash -n scripts/hooks/pre-commit`、`make -n hooks`、`check-docs-prompts.sh`、`check-api-docs.py` 通过 |
| `d1e77aee` | B 级清理（B4/B9） | 删 `wafred-waf/examples/_fp_triage.rs`、`benches/{nginx.conf,pingap.toml,README.md}`；清理 `.dockerignore` | 全库零引用的临时排查示例与旧 pingap `wrk` 笔记（保留 `benches/bench.rs`） | `check-docs-prompts.sh`、`cargo check --all-targets`、`cargo test -p wafred-waf` (280 passed) 通过 |
| `0f8c5529` | 品牌修复 | 改 `CLA.md`、`SECURITY.md`、`site/src/content/docs/{en,es,fr,ja,zh}/security.md` | 修复 23 处 `shuaiZend/WAFred` 错链为 `oyport/wafred`、对齐 `1.0.x` 支持版本线及 WAFred CLA | `git grep` 0 处错链、`check-docs-prompts.sh`、`site` `check-content.ts` (4,479 项) 通过 |
| `89715eaf` | 构建/发布修复 | 改 `Dockerfile`、`Dockerfile.perf`、`.github/workflows/release.yml` | 补全缺失的 `wafred-tunnel` 成员与 `src/edge_main.rs`；补齐 `release.yml` 漏传的 `wafred-agent`/`wafred-tunnel`/`.spdx.json` 与 provenance | Dockerfile 27 成员全覆盖校验、`cargo check --bin wafred-agent --features full,edge`、`cargo test -p wafred-tunnel` (51 passed) 通过 |
| `f5ae96b0` | 双上游与守卫 | 改 `UPSTREAM.md`、`CLAUDE.md`、`Makefile`；新增 `scripts/check-brand.sh` | 确立双上游策略，补齐 8 个 `wafred-*` 列表，提供离线品牌/许可/Dockerfile 一键门禁 | `make check-docs`（含 `check-brand.sh`）、`test-install-mirrors.sh`、`cargo fmt --check`、全工作区 **2,273 项 Rust 测试**与 `site/` `npm run verify`（61 页 / 3,253 链）全绿 |

### 7.2 刻意保留的关键文件（后续维护切勿误删）

- **B 级明确保留**：`CODEBUDDY.md`（被 CI `scripts/check-docs-prompts.sh` 检查且随上游同步）、`results/0.32.4/`（历史回放基线，被 `tools/waf-bench/` 引用）。
- **C 级易误删陷阱**：
  - `dist/README.md`：`src/plugin/admin.rs` 编译期通过 `rust-embed` 嵌入 `dist/`，删除会导致空目录丢失进而破坏全新构建与 Docker 构建。
  - `packaging/debian/README.md`：`cargo-deb` 要求该目录存在以生成 systemd 维护脚本。
  - `wafred-server/assets/`：运行期 ASN 映射表与单测夹具。
  - `conf/*.toml`：被 `Cargo.toml` deb 打包与 `scripts/check-docs-prompts.sh` 校验。

---

## 8. 风险、技术债与待办优先级

| 优先级 | 类别 | 问题与现状 | 建议行动 |
|---|---|---|---|
| **P0** | 安全 / 代理上游 | [docs/upstream-sync.md](./docs/upstream-sync.md) 列出的 `pingap-upstream` 安全修复尚未移植：`fd6fe1a3`（路径归一化防绕过）、`cc2e68a0`（审计缺口核查）、`2d895b21`（拆分 Cookie 合并与目标校验） | 按 `docs/upstream-sync.md` 顺序逐项人工移植并补齐单测 |
| **P0** | 运维环境 | 开发机 `192.168.6.64` 根分区 `/` 仅余 ~950 MB（95% 占用），且 `/opt/wafred-build/rustup` 未装 `clippy` 与 `typos` | 清理 `/opt/wafred-build/` 历史 `1.0.2`/`1.0.3`/`1.0.4` 临时构建目录释放数 GB 空间，再安装 `clippy` 与 `typos` |
| **P1** | 许可与发布合规 | `release.yml` 打包归档复制了 `LICENSE` 但未随包复制 `NOTICE`；仓库无 `cargo-deny` 自动化第三方许可证白名单门禁 | 在 `release.yml` 三个 tarball 步骤中补上 `cp NOTICE "$ASSET/"`；引入 `cargo-deny`（或 `deny.toml`）在 CI 拦截 GPL/AGPL 等不兼容依赖 |
| **P1** | 代理稳定性 | `pingap-upstream` 的 `0f7a981b`（Pingora 0.9 `BrotliTail` 修复）与 `b29acc17`（ACME CA/DNS 调用超时包装）尚未移植 | 在下一次常规维护窗口移植 |
| **P1** | CI 门禁 | `ci.yml` 的 `docs` 作业目前未显式调用 `./scripts/check-brand.sh`（虽然 `Makefile` `check-docs` 已接入，但 `ci.yml:440` 直接调用 `check-docs-prompts.sh`） | 在 `.github/workflows/ci.yml` 的 `docs` job 追加 `run: ./scripts/check-brand.sh`，让 PR 自动防品牌回退 |
| **P2** | 文档一致性 | ① `docs/deployment.md:595`、`docs/quick-start.md:801` 及 `site/` 中仍有 `0.32.40+` 旧 PingWAF 版本表述；② `SECURITY.md:20-24` 保留了维护者邮箱/PGP 核实草稿提示；③ `site/src/content/docs/{es,fr,ja}/security.md` 缺少 `en`/`zh` 的「隧道与信任边界」章节 | 随下次文档更新一并统一为 WAFred `1.0.x` 口径并核实 `security@waf.red` 邮箱与 PGP 密钥 |
| **P2** | 质量观测 | CI 尚无测试覆盖率统计上报（仅本地 `make cov`）与容器镜像 `docker buildx imagetools create` 证明合并 | 视团队需要接入覆盖率趋势与镜像 attestation |

---

## 9. 给下一位接手者的 10 分钟速读路径

- **第 0–2 分钟（全局边界与红线）**：
  通读本文档第 1 节与第 5–6 节，再扫一眼 [NOTICE](./NOTICE) 与 [UPSTREAM.md](./UPSTREAM.md)——先记住两件事：**双上游策略**（`pingwaf-upstream` 持续同步 + `pingap-upstream` 按需移植）与 **品牌/许可红线**（不回退 `pingwaf`，不动 `LICENSE`/`NOTICE`/版权头）。
- **第 2–5 分钟（架构与工程规范）**：
  阅读 [CLAUDE.md](./CLAUDE.md) 的 *Architecture*、*Features and feature gates* 与 *CI gates* 节，理解 `pingap-*`（19 个代理底座）与 `wafred-*`（8 个自有模块）的分工、互斥 TLS feature（`openssl` vs `tls-rustls`）以及 `src/wafred.rs` 的翻译桥接职责。
- **第 5–8 分钟（核心入口与协议真源）**：
  快速浏览 4 个关键文件建立代码心智图：
  1. [Cargo.toml](./Cargo.toml)（Workspace 成员、3 个发布二进制与版本统一机制）
  2. [wafred-proto/proto/control_plane.proto](./wafred-proto/proto/control_plane.proto)（控制面与数据面的全部 gRPC 契约）
  3. [src/wafred.rs](./src/wafred.rs)（`all-in-one` / `server` / `agent` 启动编排）
  4. [wafred.toml](./wafred.toml) & [docker-compose.yml](./docker-compose.yml)（默认运行配置与端口）
- **第 8–10 分钟（本地一键体检）**：
  在 Linux 开发环境执行 3 条命令确认手头一切绿灯：
  ```bash
  make check-docs                              # API 路由 + 品牌守卫 + 文档链接
  cargo check --locked --features full --all-targets
  cargo test --locked -p wafred-waf            # 秒级跑通 280 个 WAF 核心单测
  ```
  之后即可按 [CONTRIBUTING.md](./CONTRIBUTING.md) 与本文档第 4 节 SOP 开展功能开发或上游同步。
