#!/usr/bin/env bash
# Build one host-native server archive without the Electron distribution.
set -euo pipefail
cd "$(dirname "$0")/../../.."
scripts=config/scripts/orcad-distribution
target=$(node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$scripts/prebuilds/build-orcad-prebuilds.mjs" --print-slot)
case "$target" in
  linux-x64-glibc|linux-arm64-glibc) ;;
  *) echo "DevBox requires Linux x64 or arm64 with glibc. Detected $target." >&2; exit 1 ;;
esac

export CARGO_BUILD_JOBS=2 GOMAXPROCS=2 RAYON_NUM_THREADS=2
runner=pnpm
command -v pnpm >/dev/null || runner=npm
"$runner" run build:packages
(cd mobile && "$runner" run postinstall)
"$runner" run build:mobile-web
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$scripts/template/build-orcad-template.mjs" --targets "$target"
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$scripts/server-artifact/pack-orcad-server-artifact.mjs" \
  --template out/orcad-template --target "$target" --expected-runtime node
