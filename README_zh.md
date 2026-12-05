<div align="center">

# 🛡️ WAFred

**基于 [`pingap`](https://github.com/vicanso/pingap) 与 Cloudflare [`Pingora`](https://github.com/cloudflare/pingora) 构建的分布式、集中控制的高性能 Web 应用防火墙（WAF）。**

语义级攻击检测 · Cloudflare 风格规则 · CC 与 Bot 防护 · TLS 自动签发 · 后量子 TLS · 内嵌多语言控制台

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./LICENSE)
[![Rust](https://img.shields.io/badge/rust-1.96%2B-orange.svg)](https://www.rust-lang.org/)
[![CI](https://github.com/oyport/wafred/actions/workflows/ci.yml/badge.svg)](https://github.com/oyport/wafred/actions/workflows/ci.yml)
[![Docker](https://img.shields.io/badge/docker-compose%20ready-2496ED?logo=docker&logoColor=white)](./docker-compose.yml)

**[English](./README.md) | [简体中文](./README_zh.md) | [Español](./README_es.md) | [Français](./README_fr.md)**

[快速开始](#-快速开始) · [架构概览](#-架构概览) · [核心特性](#-核心特性) · [文档导航](#-文档导航) · [参与贡献](./CONTRIBUTING.md)

</div>

---

## 📖 WAFred 是什么？

**WAFred** 是一款高性能的开源 **Web 应用防火墙（WAF）**，把边缘安全能力带到你自己掌控的基础设施中。它构建于 [`pingap`](https://github.com/vicanso/pingap)——一款由 Cloudflare [`Pingora`](https://github.com/cloudflare/pingora) 网络框架驱动的生产级反向代理——之上，并提供**分布式、集中控制**的安全层。

单一的**控制面（Control Plane）**负责定义站点、规则与策略；一个或多个**数据面（Data Plane）Agent** 在边缘执行它们。规则、日志与指标通过持久化的 **gRPC 双向流**在两者之间流转，因此在控制台修改策略后，几秒内即可下发到所有 Agent——无需重载、无需停机。

- 🎯 **语义级检测**——通过 `libinjection` + Aho-Corasick 签名匹配、异常评分以及 Cloudflare 风格表达式规则，覆盖 SQLi / XSS / RCE / 路径穿越 / 命令注入。
- 🕸️ **为分布式而生**——既可单进程运行全部能力（`all-in-one`），也可将数据面横向扩展为多个独立的边缘 Agent（`server` + `agent`）。
- 🧭 **开箱即用，默认关闭**——每一项防护能力默认关闭，按站点单独开启，让你对流量拥有完全的掌控。
- ⚡ **纯 Rust 打造**——内存安全、异步 I/O，单个自包含二进制文件，控制台已内嵌其中。

> WAFred 是基于 Apache-2.0 许可的 [PingWAF 代码库](https://github.com/shuaiZend/PingWAF) 独立开发的后续项目，与原 PingWAF 维护者、Cloudflare 及 `pingap` 维护者均无隶属或背书关系。详见 [NOTICE](./NOTICE) 与[致谢](#-致谢)。

---

## 🏗️ 架构概览

<img src="./asset/readme-architecture.svg" alt="WAFred 架构：客户端经 HTTP/HTTPS 接入边缘 Agent；每个 Agent 通过 gRPC 双向流与控制面同步规则与遥测；只有干净流量继续到源站" width="1000">

控制面与数据面通过 `ControlPlane` gRPC 服务通信（定义于 [`control_plane.proto`](./wafred-proto/proto/control_plane.proto)），共包含 7 个 RPC：

| RPC | 类型 | 用途 |
| --- | --- | --- |
| `RegisterAgent` | 一元调用 | Agent 加入集群，获取 ID 与心跳间隔 |
| `Heartbeat` | 双向流 | 上行存活/统计/每站点证书状态，下行实时命令 |
| `SyncRules` | 服务端流 | 策略变更时将规则包推送到 Agent |
| `ShipLogs` | 客户端流 | 批量请求/攻击日志流式上报控制面 |
| `ShipCertEvents` | 客户端流 | Agent 捕获的 ACME 签发事件流式上报控制面 |
| `ShipMetrics` | 客户端流 | 批量流量指标流式上报控制面 |
| `GetSiteConfig` | 一元调用 | Agent 拉取单个站点的完整配置 |

**同一个二进制，两种部署形态：**

- **All-in-One（一体化）**——控制面 + 数据面运行于单进程。适合单节点、小型部署与本地评估。
- **Distributed（分布式）**——一个独立的 `server`（控制面）+ 多个边缘 `agent` 进程。适合集群、多地域部署与集中管理。

---

## ✨ 核心特性

### 🛡️ 安全检测
- **语义级 WAF 引擎**，覆盖 SQL 注入、XSS、RCE、路径穿越与命令注入——由 `libinjection` 启发式算法与 Aho-Corasick 多模式签名匹配驱动。
- **四阶段流水线**：`normalize`（请求归一化）→ `signatures`（签名 / libinjection）→ `expression`（规则表达式）→ `anomaly score`（加权异常评分）。
- **Cloudflare 风格表达式规则**——可编写形如 `http.request.uri.path contains "/admin" and ip.src in {1.2.3.0/24}` 的条件。
- **异常评分**，四种裁决结果：`Pass`（放行）、`Monitor`（观察）、`Block`（拦截）、`Challenge`（挑战）。
- **托管规则集**——可按站点开关的精选签名。

### 🤖 CC 与 Bot 防护
- **CC 防护 / 5 秒盾**——JavaScript 挑战、PoW（工作量证明）与交互式挑战，配合 HMAC 签名 clearance cookie。
- **Bot 防护**——验证 Bot 白名单直接放行、已知浏览器 UA 放行，其余流量按配置动作处置；TLS 指纹与行为分析在路线图中。

### 🚦 访问控制
- **IP 访问规则**——`block` / `allow` / `challenge` / `js_challenge`，支持 CIDR 网段、CSV 批量导入与命名规则。
- **全局 IP 分组**——可订阅的 CIDR 列表（纯文本、JSON 或 Cloudflare IP 段 API），按周期自动同步到所有站点，并记录同步错误。
- **Geo 地域限制**——按国家与 ASN（自治系统号）放行或拦截，支持"拦截未知国家"策略。
- **多维限流**——按 IP、主机、路径、ASN、国家以及请求头/Cookie/查询参数等维度计数限流。
- **路径限制**——按路径、表达式和每周时段配置阻止、次数阈值、Basic 认证或 OIDC 登录；普通阻止不会将 IP 加入黑名单。

### 🌊 流量管理
- **源站池与路由**——将上游节点组成源站池，支持负载均衡（轮询、最小连接、随机或按 IP/URL/路径/头部/Cookie/查询参数一致性哈希），并按前缀、精确匹配或正则路由请求；路由可限定到某个 IP 分组，从而让同一路径对办公网或合作方地址走不同的源站池。
- **边缘缓存**——按站点磁盘配额与 LRU 驱逐，支持 stale-while-revalidate 与浏览器 TTL 控制。
- **请求 / 响应改写**——头部、路径、查询参数、状态码与响应体查找替换。
- **自定义错误页**，基于 Tera 模板渲染；对 WAF 拦截、站点暂停等边缘生成的响应同样生效。
- **暂停站点**——在控制台一键暂停后，所有请求返回 `503` 维护页，证书照常握手、流量照常入日志。
- **隧道（Tunnel）**——内网服务**无需入站端口、无需公网 IP** 即可接入：独立二进制 `wafred-tunnel` 主动向边缘节点拨号，绑定隧道的源站池经正常请求链路（WAF、限流、缓存、日志、证书）转发。配对与管理统一在 **边缘节点 → 隧道** 页；详见 [用户指南](docs/zh/user-guide.md#tunnel内网服务免入站端口接入)。

### 🔐 TLS 与证书
- **后量子 TLS 密钥交换**——TLS 1.3 优先协商混合组 **`X25519MLKEM768`**（OpenSSL 3.5+ 与 rustls + aws-lc-rs），并保留 X25519/P-256 回退。策略（`prefer` / `require` / `off`）可按站点（下游）与源站池（上游）分别配置；控制台展示协商组、TLS 版本、后量子状态、证书签名算法与 TLS 后端。
- **ACME / Let's Encrypt 自动签发与续期**，直接在边缘完成（HTTP-01 与 DNS-01）。
- **多 DNS 提供商**支持 DNS-01（阿里云、Cloudflare、腾讯云 DNSPod、华为云、彩虹DNS、手动）。
- **每站点证书状态**（`valid` / `即将过期` / `expired`）通过心跳上报控制面，并提供可检索的 ACME 事件日志。
- **HSTS 与强制 HTTPS** 在边缘生效，`max-age` 默认半年（15552000 秒）。
- **双向 TLS（mTLS）**——控制面内生成或导入 CA、签发客户端证书，吊销即时在边缘生效；证书被吊销或签发给其他站点时一律拒绝。
- **HTTPS 回源证书校验是显式开关**——「系统设置 → 回源」提供全局默认值，单个回源池可覆盖。默认接受任意回源证书，自签名与内网 CA 环境升级后不受影响；源站持有受信任证书时应显式开启校验。

### 📊 可观测性
- **全量请求日志写入 Elasticsearch**，支持响应体截断与 WAL 缓冲以保证可靠性。
- **请求与响应原文采集**——PostgreSQL 中保存头部、请求/响应体前缀、真实大小与截断标记，可在控制台一键复制为 `curl` 命令复现请求。头部按原样保存（含 Cookie），以便安全复现场景。
- **Analytics 分析**面板，呈现流量与攻击趋势。
- Agent 健康、流量统计与缓存命中/驱逐指标通过心跳上报控制面。

### 🎛️ 管理控制台
- **JWT + bcrypt 认证**与**多租户**隔离。
- **Passkey 通行密钥登录**（WebAuthn）——在设置页绑定平台认证器或安全密钥后即可免密码登录。
- **内嵌多语言控制台**（English / 简体中文 / 日本語），通过 `rust-embed` 编译进二进制。
- **所有功能默认关闭**——按站点显式开启防护。
- **配置版本管理**——控制台可筛选列出全部配置快照，将任一版本与其前一版本逐表对比，并在二次确认后回滚。

---

## 📊 WAFred 1.0.4 基准测试结果

<img src="./asset/readme-effectiveness.svg" alt="WAFred 1.0.4 在 33,877 条 blazehttp 语料上的结果，与早期 PingWAF P13 和其他防火墙历史数据对比" width="1000">

本地重建的 WAFred 1.0.4 测试候选版本已回放公开的 [blazehttp](https://github.com/chaitin/blazehttp) 全量语料（33,877 条 HTTP 请求：恶意 658 / 正常 33,219）。拦截数包括 WAF 拦截与质询；正常流量受影响也统计这两类响应。

| 档位 | 攻击拦截 | 正常流量受影响 | 语料回放 p50 / p95 |
|---|---:|---:|---:|
| Normal | 397/658（60.33%） | 4/33,219（0.012%） | 43 / 48 ms |
| Normal + 请求体检测 | 494/658（75.08%） | 12/33,219（0.036%） | 43 / 48 ms |
| Strict | 501/658（76.14%；491 拦截、10 质询） | 4/33,219（0.012%） | 43 / 48 ms |
| Strict + 请求体检测 | **632/658（96.05%；622 拦截、10 质询）** | **19/33,219（0.057%）** | 43 / 48 ms |

### 与其他防火墙的历史数据对比

| 产品 / 模式 | 恶意样本 | 拦截数 | 正常样本 | 受影响数 | 报告 p95 |
|---|---:|---:|---:|---:|---:|
| WAFred Normal | 658 | 397（60.33%） | 33,219 | 4（0.012%） | 48 ms* |
| WAFred Normal + body | 658 | 494（75.08%） | 33,219 | 12（0.036%） | 48 ms* |
| WAFred Strict | 658 | 501（76.14%） | 33,219 | 4（0.012%） | 48 ms* |
| WAFred Strict + body | 658 | **632（96.05%）** | 33,219 | **19（0.057%）** | 48 ms* |
| PingWAF 早期 P13 · Normal | 658 | 396（60.2%） | 33,219 | 5（0.015%） | 5 ms‡ |
| PingWAF 早期 P13 · Normal + body | 658 | 473（71.9%） | 33,219 | 14（0.042%） | ~3 s‡ |
| PingWAF 早期 P13 · Strict | 658 | 500（76.0%） | 33,219 | 5（0.015%） | 4 ms‡ |
| PingWAF 早期 P13 · Strict + body | 658 | 617（93.8%） | 33,219 | 21（0.063%） | ~3 s‡ |
| SafeLine 免费版 · strict | 575 | 438（76.17%） | 33,094 | 73（0.22%） | 64.34 ms† |
| SafeLine 免费版 · balanced | 575 | 412（71.65%） | 33,094 | 23（0.07%） | 70.05 ms† |
| ModSecurity PL4 | 575 | 544（94.61%） | 33,094 | 17,362（52.46%） | 28.89 ms† |
| ModSecurity PL1 | 575 | 401（69.74%） | 33,094 | 5,819（17.58%） | 31.15 ms† |
| Cloudflare 免费版 | 570 | 61（10.70%） | 32,780 | 23（0.07%） | 288.96 ms† |

WAFred 行是 2026-11-22 修正 framing 后的本地实测。PingWAF 早期 P13 行来自同一名义语料上的旧版本测试，但当时回放器未正确描述部分请求体，并产生 15 个 framing 相关 HTTP 500；本轮使用修正后的请求 framing。两组数据用于呈现版本测试结果，不构成严格控制变量的前后对照。SafeLine、ModSecurity、Cloudflare 数值来自 [blazehttp 基准](https://github.com/chaitin/blazehttp)的历史记录，本轮未重测。*WAFred p95 包含测试虚拟机、代理和模拟源站；†其他 p95 使用不同链路，不可直接比较。‡PingWAF p95 来自较早的回放环境，body 档长尾包含客户端上传耗时。

已修正回放器：为带请求体但未声明 framing 的样本补充准确 `Content-Length`，并截去单个合法长度之外的多余尾字节。此改动消除了由语料 framing 错误造成的 15 个 HTTP 500。测试候选版本还补充了有界表单/ multipart 请求体解析和 Base64 路径分段扫描。gzip 套件中，不检查请求体时拦截 0/8 条攻击；Normal + body 拦截 7/8；Strict + body 拦截 8/8。

另一次 256 并发、3 分钟 Strict + body 稳态测试完成 931,266 个 2 KiB POST，吞吐 5,172 RPS、错误为 0。512 并发时，部署进程软文件句柄上限 1,024 导致 30 个 GET 和 68 个 POST 返回 502；隔离实例提高到 65,536 后均未再出现 502。语料 p95 包含代理链路开销，不是 WAF 单独处理时延。完整方法、HTTPS、漏报分析和归档信息见**[WAFred 1.0.4 完整测试报告](./docs/wafred-baseline-test-report-2026-11-22.md)**；[基准附录](./docs/waf-benchmark-report.md)并列早期 PingWAF P13 与本轮 WAFred 结果。

## 🧱 技术栈

| 层次 | 技术 |
| --- | --- |
| 数据面 / 代理 | Rust · [`Pingora`](https://github.com/cloudflare/pingora) · [`pingap`](https://github.com/vicanso/pingap) |
| 控制面 API | [`Axum`](https://github.com/tokio-rs/axum)（REST）· [`tonic`](https://github.com/hyperium/tonic)（gRPC） |
| 持久化 | [`SeaORM`](https://www.sea-ql.org/SeaORM/) · PostgreSQL 14+（推荐 16） |
| 日志存储 | Elasticsearch（可选） |
| 控制台 | React 19 · Vite · Tailwind CSS v4（通过 `rust-embed` 内嵌） |
| WAF 引擎 | `libinjection` · Aho-Corasick · 表达式求值器 |

**核心 crate：**

| Crate | 职责 |
| --- | --- |
| [`wafred-proto`](./wafred-proto) | 控制面 gRPC 协议定义（单一来源：`control_plane.proto`） |
| [`wafred-server`](./wafred-server) | 控制面：Axum REST + tonic gRPC + SeaORM/PostgreSQL + ES 日志 + 内嵌前端 + Agent 健康监控 |
| [`wafred-agent`](./wafred-agent) | 数据面 Agent：连接控制面、规则缓存 + 磁盘持久化、回传日志/指标、接收命令 |
| [`wafred-waf`](./wafred-waf) | 检测引擎：归一化 → 签名 → 表达式 → 异常评分 |
| [`wafred-challenge`](./wafred-challenge) | 动态挑战子系统：JS 5 秒盾、交互式挑战、PoW、浏览器指纹、HMAC 签名 clearance cookie |
| `wafred-profiler` / `wafred-system`（无 README） | 进程内 CPU/内存归因与快照，经 `/api/v1/system/profile` 与 `/api/v1/system/metrics` 提供 |

WAFred 的操作入口使用 `wafred` 命令、`WAFRED_*` 环境变量、`wafred.service`、
`/etc/wafred` 与 `/var/lib/wafred` 路径、`wafred` PostgreSQL 用户/数据库和
`wafred` ES 索引前缀和 `WAFRED-*` 托管规则 ID。旧 PingWAF 部署不会自动迁移；
例如需将 `PINGWAF_*` 改为 `WAFRED_*`、将 `PINGWAF-1001` 改为 `WAFRED-1001`。
WAFred 自有 Rust crate 名称和目录已统一为 `wafred-*`；继承自 PingAP 的代理底座保留
`pingap-*` 命名。旧 PingWAF 运行标识不会作为兼容别名读取。

---

## 🚀 快速开始

两条典型路径：**Docker Compose**（一条命令，`all-in-one` 模式 + PostgreSQL；预编译二进制仅提供 Linux amd64/arm64——见 [Releases 页面](https://github.com/oyport/wafred/releases)），或**源码构建**（Rust 1.96+、Node.js 26.12.1+、`protoc`）。

```bash
# 路径 A —— Docker Compose（推荐；无需克隆仓库；缺少 Docker 时需 root/sudo）
curl -fsSL https://raw.githubusercontent.com/oyport/wafred/main/deploy/compose/install.sh | bash
# 或克隆本仓库后执行：
docker compose up -d

# 路径 B —— 源码构建
git clone https://github.com/oyport/wafred.git && cd wafred
cd web && npm ci && npm run build && cd ..
cargo build --release --bin wafred --features full
./target/release/wafred all-in-one --db-url "postgres://wafred:wafred@localhost:5432/wafred"
```

若所在地区访问 GitHub 或 GHCR 较慢，两种安装脚本都支持自定义下载加速前缀；
Compose 安装还可单独指定 OCI 镜像前缀。配置方法见[安装加速说明](./docs/zh/install-mirror.md)。

随后打开控制台 **https://localhost:9080**（HTTPS，首次启动自动生成自签名证书），使用 `admin@wafred.local` / `wafred123` 登录——**生产环境务必修改默认密码与 `WAFRED_JWT_SECRET`**。

👉 完整安装向导、交互式安装器、TLS/端口参数说明见**[官网安装页](https://waf.red/zh/install/)**；分步上手见**[官网快速上手页](https://waf.red/zh/quickstart/)**；仓库内完整流程（数据库准备、首个站点、分布式 Agent、systemd）见 **[docs/quick-start.md](./docs/quick-start.md)**。

---

## 🧭 运行模式

WAFred 是单一二进制（`wafred`），与 `pingap` 共享入口。它通过 CLI 子命令**或** `WAFRED_MODE` 环境变量选择运行模式。旧的 `pingwaf` 可执行名和 `PINGWAF_*` 环境变量不再支持。

| 模式 | 命令 | 角色 |
| --- | --- | --- |
| **控制面** | `wafred server` | REST API + gRPC 服务 + 控制台 + PostgreSQL。不代理流量。 |
| **数据面** | `wafred agent` | 连接远端控制面，执行规则，在 :80/:443 代理流量。 |
| **All-in-One** | `wafred all-in-one` | 单进程同时运行上述两者（Agent 通过本地回环连接 Server）。 |

```bash
# 等价于 `wafred all-in-one`
WAFRED_MODE=all-in-one ./wafred
```

---

## ⚙️ 配置说明

WAFred 通过 **TOML 配置文件**、**`WAFRED_*` 环境变量**与 **CLI 参数**进行配置，优先级依次升高（后者覆盖前者）。只识别 `WAFRED_*` 环境变量前缀。

```bash
wafred all-in-one --config /etc/wafred/wafred.toml

WAFRED_CONFIG=/etc/wafred/wafred.toml wafred all-in-one   # 等价写法
```

> ℹ️ 仓库根目录的 [`wafred.toml`](./wafred.toml) 是可用的示例配置——用
> `--config` 指定后，其中 `[server]` / `[agent]` 两张表即会生效（启动时会打印
> `wafred: loaded N setting(s)`）。键名即 CLI 参数名（下划线形式，如
> `admin_addr`、`max_body_log_size`）；无法识别的键会被提示并忽略。

### 关键环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `WAFRED_CONFIG` | — | TOML 配置文件路径 |
| `WAFRED_MODE` | — | `server`、`agent` 或 `all-in-one` |
| `WAFRED_DB_URL` | `postgres://wafred:wafred@localhost:5432/wafred` | PostgreSQL DSN |
| `WAFRED_ADMIN_ADDR` | `0.0.0.0:9080` | REST API + 控制台监听地址 |
| `WAFRED_GRPC_ADDR` | `0.0.0.0:9090` | gRPC 控制面监听地址 |
| `WAFRED_JWT_SECRET` | `change-me-in-production` | JWT 签名密钥（**≥ 16 字符**，生产必改） |
| `WAFRED_ADMIN_EMAIL` | `admin@wafred.local` | 初始管理员邮箱 |
| `WAFRED_ADMIN_PASSWORD` | `wafred123` | 初始管理员密码（**生产必改**） |
| `WAFRED_ALLOW_REGISTRATION` | `true` | `POST /api/v1/auth/register` 是否接受注册（`docker-compose.yml` 已将其设为 `false`） |
| `WAFRED_HEARTBEAT_INTERVAL` | `15` | 控制面在注册时下发给 Agent 的心跳间隔（秒）。Agent 侧的 `--heartbeat-interval-secs` 读取同一变量但回退值为 `30`，且仅在控制面未下发间隔时生效 |
| `WAFRED_TLS_ENABLED` | `true` | REST API 与控制台是否以 HTTPS 提供服务（替换前为自签名证书）；置于 TLS 终止代理之后时设为 `false` |
| `WAFRED_TLS_SANS` | 主机名、`localhost`、`127.0.0.1` | 生成的自签名证书所覆盖的 SAN 列表（逗号分隔） |
| `WAFRED_SERVER_URL` | `http://localhost:9090` | *（agent）* 控制面 gRPC 地址 |
| `WAFRED_API_KEY` | *（空）* | *（agent）* API Key；为空则通过本地回环自动注册 |
| `WAFRED_CACHE_DIR` | `./data/cache` | *（agent）* 本地规则缓存目录 |
| `WAFRED_ES_ENABLED` | `false` | 是否启用 Elasticsearch 日志投递 |
| `WAFRED_ES_URLS` | *（空）* | 逗号分隔的 Elasticsearch 地址 |

### 默认端口

| 端口 | 用途 |
| --- | --- |
| `9080` | REST API + 内嵌控制台（HTTPS；健康检查 `GET /healthz`，HTTP 亦可访问） |
| `9090` | gRPC 控制面（Agent 连接此端口） |
| `80` / `443` | 代理流量（创建首个站点后绑定；`443` 在签发或上传证书后才会开启——此前仅 `80` 端口提供 HTTP 服务） |

👉 完整配置参考：**[docs/deployment.md](./docs/deployment.md)** 与 **[docs/api.md](./docs/api.md)**。

---

## 📚 文档导航

| 文档 | 内容 |
| --- | --- |
| [WAFred 1.0.0 发布说明](./docs/releases/1.0.0.md) | 首次发布的功能变更、兼容性及迁移提示 |
| [docs/quick-start.md](./docs/quick-start.md) | 从零开始，保护你的第一个站点 |
| [docs/deployment.md](./docs/deployment.md) | Docker、二进制 + systemd、分布式拓扑 |
| [docs/cli.md](./docs/cli.md) | 管理员二进制 CLI——运行模式、运维子命令、故障处置手册（[中文版](./docs/zh/cli.md)） |
| [docs/user-guide.md](./docs/user-guide.md) | 控制台使用、站点、规则与策略 |
| [docs/zh/http-lifecycle.md](./docs/zh/http-lifecycle.md) | 请求生命周期：各项功能在流水线中的执行阶段（WAF 检查顺序、缓存、错误页）与调试方法 |
| [docs/zh/waf-test-plan.md](./docs/zh/waf-test-plan.md) | WAF 测试方案——分层模型、blazehttp 用例选取、口径与验收门槛 |
| [docs/zh/waf-test-report.md](./docs/zh/waf-test-report.md) | WAFred 1.0.4 实测效果——拦截率、误报、性能与限制 |
| [docs/wafred-baseline-test-report-2026-11-22.md](./docs/wafred-baseline-test-report-2026-11-22.md) | WAFred 1.0.4 完整测试报告与原始结果校验值 |
| [docs/waf-benchmark-report.md](./docs/waf-benchmark-report.md) | WAFred 1.0.4 当前档位结果与早期 PingWAF 测试背景 |
| [docs/api.md](./docs/api.md) | REST API 参考（`https://<host>:9080/api/v1`） |
| [docs/README.md](./docs/README.md) | 完整文档索引 |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | 如何参与贡献 |
| [SECURITY.md](./SECURITY.md) | 漏洞披露政策 |
| [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) | 社区行为准则 |

---

## 🤝 参与贡献

欢迎贡献代码！在提交 Pull Request 前，请先阅读 **[CONTRIBUTING.md](./CONTRIBUTING.md)**；如需负责任地报告安全漏洞，请见 **[SECURITY.md](./SECURITY.md)**，并通过 [WAFred GitHub 私密漏洞报告](https://github.com/oyport/wafred/security/advisories/new) 私密提交，切勿在公开 Issue 中披露漏洞细节。

---

## 🙏 致谢

WAFred 建立在优秀的开源项目之上：

- **[PingWAF](https://github.com/shuaiZend/PingWAF)**——WAFred 初始版本所基于的 Apache-2.0 开源代码库。
- **[pingap](https://github.com/vicanso/pingap)**（作者 Tree Xie）——WAFred 数据面所依托的反向代理基础（路由、插件、ACME、缓存、热重载）。
- **[Pingora](https://github.com/cloudflare/pingora)**（Cloudflare）——驱动 `pingap` 的异步网络框架。
- **[libinjection](https://github.com/client9/libinjection)**——WAF 引擎所使用的 SQLi/XSS 检测启发式算法。

WAFred 是独立维护的衍生项目，继续开发 WAF 控制面、数据面 Agent 与检测引擎。项目采用 **[Apache License 2.0](./LICENSE)** 分发，保留原始版权声明，并在 [NOTICE](./NOTICE) 标明来源。WAFred 与原 PingWAF 维护者、Cloudflare 及 `pingap` 项目**均无关联，也未获其背书**。

---

## 📄 License

WAFred 基于 **[Apache License 2.0](./LICENSE)** 发布。
