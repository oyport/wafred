# WAFred 1.0.4 基准测试与修复报告

测试日期：2026-11-22<br>
语料：`chaitin/blazehttp`，commit `afc88a94d03db1cd52156c34c3c9c58053c9f658`<br>
范围：全量攻击/正常请求回放、固定漏报/误报回归、gzip 请求体、自签证书 HTTPS 和原部署容量数据复核

## 结论摘要

- 原始漏报统计受到回放器 framing 错误影响：不少带请求体的语料没有 `Content-Length`/`Transfer-Encoding`，回放器却按原始字节发送，实际服务器按无请求体处理。修正回放器后，严格档请求体检查全量拦截为 **632/658（96.05%）**，正常请求受影响 **19/33,219（0.057%）**。
- 另外 15 条正常样本的实际字节数超过它们声明的 `Content-Length`，代理拒绝额外数据并返回 HTTP 500。修正回放器以声明长度截断后，四档全量测试的 HTTP 500 均为 0；这不是 WAF 的 15 条误拦截。
- 对原始 WAFred 二进制使用同一修正回放器做 Strict 与 Strict + body 对照：候选分别新增拦截 1 条和 2 条攻击，没有丢失已有命中，也没有增加正常样本误拦或质询。
- 完成四档各 33,877 条全量回放、四档 gzip 套件、自签证书 HTTPS 和 20 条漏报/27 条误报固定集。HTTP 与 HTTPS 的规则探针均按预期返回。
- `waf-node` 上现有 all-in-one 生产进程未停止、修改或替换。候选构建仅在隔离进程中测试，尚未部署。

## 被测对象与隔离环境

被测候选为当前源码加本轮修复后构建的 `wafred 1.0.4`，SHA-256：

```text
93b4b6e92e39eb3417dabec510945fe847667660ffad0493c1a3f31d50fc9796
```

原部署二进制 SHA-256 为 `2b3842ecb6bba54ba165f4e0cafbc0bd9ca98ddf6e90077f523c25351dedbd65`。原二进制只用于同回放器 Strict + body 对照与此前的容量基准。

五台 Debian 13 虚拟机均为 12 vCPU、约 7.7 GiB 内存和 20 GB 虚拟磁盘：

| 节点 | 用途 |
|---|---|
| `waf-node` | 已部署 WAFred；本轮另起隔离测试进程 |
| `origin-node` | HTTP 模拟源站 `:6199` |
| `loadgen-1`、`loadgen-2` | 并发负载发生器 |
| `archive-node` | 结果归档 |

全量请求回放在 `waf-node` 上通过隔离 listener `127.0.0.1:6188` 转发到 `origin-node:6199`。`run_suite.sh` 在每轮测试后关闭它自己启动的 WAF/模拟源站；完成后仅 `waf-node` 生产 listener `:18080`、`:18443` 保持原状监听。

## 漏拦截归因与修复

### 回放器没有正确描述请求体

BlazeHTTP 原始夹具中有请求体但未携带 framing 头的样本。原 `replay.py` 未补齐长度，直接写 socket；HTTP/1.1 服务端因此把请求解释为没有请求体。攻击载荷没有进入 WAF 请求体检测，这类样本此前被记作“WAF 漏报”，其实是测试夹具没有把载荷作为请求体发送。

回放器现有如下规则：

- 非空请求体缺少 `Content-Length` 和 `Transfer-Encoding` 时，按实际字节数补 `Content-Length`。
- 存在且只有一个语法有效的 `Content-Length` 时，丢弃其后多出的字节。本回放器每条 TCP 连接只发送一个请求，因此这些字节不是另一条需保留的流水线请求。
- 多个/非法 `Content-Length` 和 `Transfer-Encoding` 用例保持原样，用于协议层测试。

此外，15 条正常夹具在合法 `Content-Length` 之后还附加了尾字节。旧回放器把它们发给上游后触发 `Sent data after end of body`，WAF 返回 500，而同一请求体按声明长度直连模拟源站返回 200。截断 framing 外的字节后，四个档位的 15 个 500 全部消失。

### WAF 归一化和规则缺口

- 未声明 `Content-Type` 的表单正文此前作为一个弱类型整体扫描，单个高风险字段可能达不到 Strict 评分阈值。现在仅对具备明确 `key=value` 或 multipart boundary/`Content-Disposition` 结构的正文进行有界字段解析。
- 对 Base64 编码的独立 URI 路径段，整条路径前导 `/` 会令整值 Base64 解码失败。现在在长度上限内逐段解码并加入普通规则扫描。
- Strict 新增关键级 `alert.call(` 和 `prompt.call(` 签名，便于将单个已解码 JavaScript 调用判为高风险；规则在 Normal 档不装配。

针对根因加了回归测试：未声明类型的 URL-encoded/multipart 表单、Base64 路径段、无害表单、HTTP body framing 和 `Content-Length` 尾字节。回放器单元测试 4/4 通过。`cargo test -p wafred-waf` 为 271/271 通过，`cargo fmt --all -- --check` 通过。

## 全量语料测试

共 33,877 条：恶意 `.black` 658 条，正常 `.white` 33,219 条。拦截率按 403 与 503 质询合计；误报按正常请求的 403/503 合计。表中时延是端到端语料回放值。

| 档位 | 攻击拦截 | 正常请求受影响 | p50 / p95 | 回放错误 | HTTP 405 | HTTP 500 |
|---|---:|---:|---:|---:|---:|---:|
| Normal | 397/658（60.33%） | 4/33,219（0.012%） | 43 / 48 ms | 0 | 1 | 0 |
| Normal + body | 494/658（75.08%） | 12/33,219（0.036%） | 43 / 48 ms | 0 | 1 | 0 |
| Strict | 501/658（76.14%；491 拦截、10 质询） | 4/33,219（0.012%） | 43 / 48 ms | 0 | 1 | 0 |
| Strict + body | **632/658（96.05%；622 拦截、10 质询）** | **19/33,219（0.057%）** | 43 / 48 ms | 0 | 1 | 0 |

每档各有一条 `CUST` 自定义方法请求返回 405，模拟源站也返回 501；它是方法层兼容性差异，不是规则命中。Strict + body 的 19 条正常样本受影响包括 17 条拦截、2 条质询。27 条 pinned 正常样本复测仍是 17 拦截、2 质询、8 放行，与全量集受影响项相同。受影响数按类别为：`other` 5（3 拦截、2 质询）、RCE 5、XSS 3、LFI 3、SQLi 1、CRLF 1、SSTI 1。

### 同一 framing 下的旧二进制对照

为隔离回放器修复与 WAF 规则变化，旧二进制和候选二进制用同一份修正回放器、同一 Strict + body 配置、同一 33,877 条样本运行，再按样本逐项比较：

| 档位 | 原二进制命中 | 修复候选命中 | 攻击新命中 | 丢失命中 | 新增正常拦截/质询 |
|---|---:|---:|---:|---:|---:|
| Strict | 500/658 | 501/658 | 1 | 0 | 0 |
| Strict + body | 630/658 | 632/658 | 2 | 0 | 0 |

Strict 档新增命中是编码 `other` 路径样本；Strict + body 额外拦截了一条 SQLi 样本。逐项 diff 显示除此之外三万余条样本 verdict 不变。此对照显示请求 framing 修复提升了旧版本的测量准确性；WAF 代码变化在统一的修正输入上增加攻击命中，没有扩大本次语料误报。

### 修复后仍未拦截的请求

Strict + body 中剩余 26 条没有得到 403/503：23 条得到 200、2 条被 HTTP 解析器以 400 拒绝、1 条自定义方法返回 405。20 条固定漏报集中抽样集里，1 条已由候选规则拦截，18 条放行，另 1 条返回 405。剩余放行样本包括多层编码、应用专用管理/探测路径、超长截断 URI，以及可见输入缺少通用恶意信号的样本；例如部分 XSS 标签样本含空参数或只含普通锚点标记，XXE 样本使用空 SYSTEM 标识符和未声明实体。

剩余样本仍作为固定漏报集，逐条确定应用语境和误报代价后再加规则。不要用覆盖整个管理路径、空参数或通用字符串的宽泛签名补齐百分比。

## 压缩请求体

候选构建重跑 10 条 gzip 套件（8 恶意、2 正常）：

| 档位 | gzip 攻击拦截 | 正常 gzip 受影响 |
|---|---:|---:|
| Normal | 0/8 | 0/2 |
| Normal + body | 7/8 | 0/2 |
| Strict | 0/8 | 0/2 |
| Strict + body | 8/8 | 0/2 |

## 自签证书 HTTPS

在隔离候选进程上另起 `127.0.0.1:16443` HTTPS 和 `127.0.0.1:16188` HTTP listener。证书 SAN 为 `DNS:wafred-test.local` 与 `IP:127.0.0.1`，客户端通过 `curl --cacert` 显式信任公有证书。测试过程没有关闭客户端证书验证。

| 检查 | 结果 |
|---|---|
| `curl --cacert` 链与主机名验证 | 通过，`verify=0` |
| curl 默认信任库 | 按预期拒绝自签名证书，退出码 60 |
| OpenSSL SNI 与证书验证 | TLS 1.2 (`ECDHE-RSA-AES256-GCM-SHA384`) 与 TLS 1.3 (`TLS_AES_256_GCM_SHA384`) 均通过；Verify return code 0 |
| HTTP / HTTPS 正常探针 | 均为 200 |
| HTTPS 未声明类型 SQLi 表单 | 403 |
| HTTPS Base64 JavaScript 路径 | 403 |

证书 SHA-256 指纹：`B5:96:65:AB:6C:CB:AA:FE:81:83:CE:7F:48:3E:F5:5E:C4:CA:1E:D3:CD:A7:38:6A:D7:60:81:46:DE:33:92:43`。TLS 在 WAFred 终止，上游 `origin-node:6199` 为 HTTP 模拟源站。本轮证明 TLS 入口、SNI/SAN、证书信任行为和解密后规则检测正常；没有测试 WAF 到上游的 TLS 或公网证书链。

## 其他防火墙数据对比

本轮在此前 PingWAF 版本测试的基础上，使用同一名义语料重新执行 WAFred 测试，并在同一对比表中列出早期 PingWAF P13 与 WAFred 1.0.4 数据。旧版回放器的请求体 framing 不完整，并造成 15 个 HTTP 500，因此该表呈现各版本实测记录，不应解读为严格控制变量的前后实验。SafeLine、ModSecurity 与 Cloudflare 的公开历史数据也保留为参考，第三方数值未在本轮重测。

| 产品 / 模式 | 恶意样本 | 拦截 | 正常样本 | 受影响 | 报告 p95 |
|---|---:|---:|---:|---:|---:|
| WAFred Normal | 658 | 397（60.33%） | 33,219 | 4（0.012%） | 48 ms* |
| WAFred Normal + body | 658 | 494（75.08%） | 33,219 | 12（0.036%） | 48 ms* |
| WAFred Strict | 658 | 501（76.14%） | 33,219 | 4（0.012%） | 48 ms* |
| WAFred Strict + body | 658 | **632（96.05%）** | 33,219 | **19（0.057%）** | 48 ms* |
| PingWAF 早期 P13 · Normal | 658 | 396（60.2%） | 33,219 | 5（0.015%） | 5 ms‡ |
| PingWAF 早期 P13 · Normal + body | 658 | 473（71.9%） | 33,219 | 14（0.042%） | ~3 s‡ |
| PingWAF 早期 P13 · Strict | 658 | 500（76.0%） | 33,219 | 5（0.015%） | 4 ms‡ |
| PingWAF 早期 P13 · Strict + body | 658 | 617（93.8%） | 33,219 | 21（0.063%） | ~3 s‡ |
| SafeLine free · strict | 575 | 438（76.17%） | 33,094 | 73（0.22%） | 64.34 ms† |
| SafeLine free · balanced | 575 | 412（71.65%） | 33,094 | 23（0.07%） | 70.05 ms† |
| ModSecurity PL4 | 575 | 544（94.61%） | 33,094 | 17,362（52.46%） | 28.89 ms† |
| ModSecurity PL1 | 575 | 401（69.74%） | 33,094 | 5,819（17.58%） | 31.15 ms† |
| Cloudflare free | 570 | 61（10.70%） | 32,780 | 23（0.07%） | 288.96 ms† |

早期 PingWAF P13 行来自相同名义语料，但使用旧 framing 回放；本轮 WAFred 行使用修正后的请求体 framing，15 个 framing 相关 HTTP 500 已消失。该对比呈现版本测试记录，不能作为严格控制变量的前后实验。SafeLine、ModSecurity、Cloudflare 数值引自 [blazehttp 项目基准](https://github.com/chaitin/blazehttp)，本轮未重测且分母不同。*WAFred p95 包含本地 VM、代理与模拟源站；†其他 p95 受公网和不同网络路径影响，不能直接作性能排名；‡PingWAF p95 来自较早的回放环境，body 档长尾包含客户端上传耗时。

## 容量结果与限制

以下网络压测来自原部署二进制 `2b3842ec…`，并非源代码修复候选。256 并发、Strict + body、2 KiB POST、3 分钟 soak 完成 931,266 个请求（5,172 RPS），HTTP 200 全部成功、连接错误 0、RSS 峰值 113.5 MiB。该轮未见持续 RSS 增长，但不足以替代长时间 soak。

512 并发时原部署进程软 `nofile=1,024`：Normal GET 出现 30 个 502，Strict + body POST 出现 68 个 502；日志显示 `Too many open files`。隔离副本将软限制设为 65,536 后均无 502。没有修改生产进程/服务单元。由于本轮修复了请求体归一化，候选构建的高并发 soak 仍须单独补测。

本轮安全矩阵为 HTTP/1.1 和模拟源站；HTTPS 测的是 WAF 入口。真实业务源站、HTTP/2/HTTP/3、多站点生产路由、限速/CC、WAF 到源站 TLS 和修复候选的长时间/高并发 soak 尚未覆盖。WAFred 行是 2026-11-22 本地候选全量复测；SafeLine 等行使用不同样本口径和环境，只作历史参考。

## 结果归档

完整候选测试结果位于 `archive-node` 的 `/opt/wafred-bench-results/20261122-wafred-candidate-fix/`。归档包含逐样本 JSONL、摘要、运行元数据、候选二进制、源码/文档快照和 HTTPS 输出，不包含 TLS 私钥。归档校验值：

| 文件 | 内容 | SHA-256 |
|---|---|---|
| `results.tar.gz` | 四档全量、旧二进制对照、gzip、triage、fp-pin、TLS 结果与运行元数据 | `f8b5f2a429394aea33be809810d57faa255476a6476f9f2159a56d301bc07a66` |
| `wafred-fixed-20261122` | 隔离测试候选二进制 | `93b4b6e92e39eb3417dabec510945fe847667660ffad0493c1a3f31d50fc9796` |
| `source.zip` | 本轮相关代码、README、方案、简要报告、站点文案和 SVG 快照（不含本完整报告） | `12cbc25f67a4c6b381d9e94e280a30ae75a3e4e66790385b75b469a5d0450a3b` |
| `server.crt` | HTTPS 自签证书公钥证书 | `f2056bd4fffe3d8ee361056e599b78ad390230f02cee2c5d9b4884f6dcb34ffe` |

`SHA256SUMS.local.txt` 可在 `archive-node` 上逐项校验。旧归档 `/opt/wafred-bench-results/20261122-baseline/` 保持不变。
