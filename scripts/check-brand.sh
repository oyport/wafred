#!/usr/bin/env bash
# Brand, license, and upstream-sync regression guard for WAFred.
#
# Run after every upstream sync (pingwaf-upstream / pingap-upstream) and before
# tagging a release:
#   ./scripts/check-brand.sh
#
# Checks (offline, no network deps):
#   1. Apache-2.0 compliance assets (LICENSE, NOTICE, upstream copyright headers)
#      remain intact.
#   2. Zero broken `shuaiZend/WAFred` owner/repo URLs across the repository.
#   3. Zero active `pingwaf` / `PINGWAF_*` / `/_pingwaf` / `__pingwaf_` /
#      `x-pingwaf-` brand regressions in runtime code, manifests, installers,
#      containers, CI workflows, and CLA (with explicit attribution allowlist).
#   4. Zero stray upstream brand image files (PingWAF/Pingap PNG leftovers).
#   5. Every Cargo workspace member is copied into Dockerfile and Dockerfile.perf.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

errors=0
fail() { echo "FAIL: $*" >&2; errors=$((errors + 1)); }
pass() { echo "OK:   $*"; }

echo "== 1. License & attribution guard =="
if [ ! -f LICENSE ] || ! grep -q "Apache License" LICENSE || ! grep -q "Version 2.0" LICENSE; then
  fail "LICENSE is missing or no longer contains Apache License Version 2.0"
else
  pass "LICENSE (Apache-2.0) intact"
fi

if [ ! -f NOTICE ] || ! grep -q "PingWAF" NOTICE || ! grep -q "WAFred" NOTICE; then
  fail "NOTICE is missing or lacks WAFred/PingWAF attribution"
else
  pass "NOTICE attribution intact"
fi

copyright_hits=$(grep -rn "Copyright 2024-2025 Tree xie" pingap-* src/ 2>/dev/null | wc -l | tr -d ' ')
if [ "${copyright_hits:-0}" -lt 100 ]; then
  fail "upstream copyright header count dropped unexpectedly ($copyright_hits < 100)"
else
  pass "upstream copyright headers intact ($copyright_hits files)"
fi

echo "== 2. Broken repo owner/name URL guard (github.com/shuaiZend/WAFred) =="
broken_urls=$(grep -rni "github\.com/shuaiZend/WAFred" . \
  --exclude-dir=.git --exclude-dir=target --exclude-dir=node_modules --exclude-dir=results \
  --exclude=check-brand.sh 2>/dev/null || true)
if [ -n "$broken_urls" ]; then
  fail "found broken github.com/shuaiZend/WAFred URLs (should be github.com/oyport/wafred):"
  printf '%s\n' "$broken_urls" >&2
else
  pass "no broken github.com/shuaiZend/WAFred URLs found"
fi

echo "== 3. Active runtime & deployment PingWAF regression guard =="
# Scan active runtime/build/deploy surfaces; exclude explicit attribution lines.
active_paths=(
  src
  wafred-agent wafred-challenge wafred-profiler wafred-proto
  wafred-server wafred-system wafred-tunnel wafred-waf
  pingap-acme pingap-cache pingap-certificate pingap-config pingap-core
  pingap-discovery pingap-health pingap-imageoptim pingap-location
  pingap-logger pingap-otel pingap-performance pingap-plugin pingap-proxy
  pingap-pyroscope pingap-sentry pingap-upstream pingap-util pingap-webhook
  web/src web/index.html web/package.json
  Cargo.toml wafred.toml wafred.service
  Dockerfile Dockerfile.runtime Dockerfile.perf docker-compose.yml
  install.sh deploy CLA.md .github/workflows
)
existing_paths=()
for p in "${active_paths[@]}"; do
  [ -e "$p" ] && existing_paths+=("$p")
done

raw_hits=$(grep -rniE 'pingwaf|/_pingwaf|__pingwaf_|x-pingwaf-' "${existing_paths[@]}" 2>/dev/null \
  | grep -vE '^Cargo\.toml:.*copyright = "2024-2026, The PingWAF Authors' \
  | grep -vE '^wafred-waf/examples/resource_bench\.rs:.*derived from PingWAF' \
  | grep -vE '^web/src/pages/SettingsPage\.tsx:.*(Original project from which WAFred was derived|WAFRED_SOURCE_PROJECT_URL)' \
  | grep -vE '^web/src/i18n/locales/.*/common\.json:.*"aboutDerived":' \
  || true)

if [ -n "$raw_hits" ]; then
  fail "found unauthorized PingWAF brand regression in active paths:"
  printf '%s\n' "$raw_hits" >&2
else
  pass "zero unauthorized PingWAF identifiers in active code/deploy paths"
fi

if grep -qi "Pingap" CLA.md; then
  fail "CLA.md still references Pingap instead of WAFred"
else
  pass "CLA.md aligned with WAFred"
fi

echo "== 4. Stray upstream brand image guard =="
stray_assets=(
  .github/assets/social-preview.png
  icons/pingap-1024.png
  icons/pingap-256.png
  asset/pingap-logo.png
)
stray_found=0
for asset in "${stray_assets[@]}"; do
  if [ -e "$asset" ]; then
    fail "stray upstream brand asset exists: $asset"
    stray_found=1
  fi
done
[ "$stray_found" -eq 0 ] && pass "no stray upstream brand images present"

echo "== 5. Dockerfile workspace member parity =="
if command -v python3 >/dev/null 2>&1 && python3 -c "import tomllib" 2>/dev/null; then
  if python3 - <<'PY'
import sys, tomllib
members = tomllib.load(open("Cargo.toml", "rb"))["workspace"]["members"]
bad = []
for df in ("Dockerfile", "Dockerfile.perf"):
    txt = open(df, "r", encoding="utf-8").read()
    for m in members:
        if f"COPY {m}/Cargo.toml" not in txt or f"COPY {m}/ {m}/" not in txt:
            bad.append(f"{df}: missing {m}")
if bad:
    for item in bad:
        print(item, file=sys.stderr)
    sys.exit(1)
print(f"OK:   Dockerfile & Dockerfile.perf cover all {len(members)} workspace members")
PY
  then
    :
  else
    fail "Dockerfile / Dockerfile.perf workspace member mismatch"
  fi
else
  echo "SKIP: python3 with tomllib unavailable"
fi

echo "== brand guard done: $errors error(s) =="
[ "$errors" -eq 0 ]
