#!/usr/bin/env bash
# Generate the Core bindings for a local SDK build and leave Git staging to the caller.
set -euo pipefail

sdk="$(cd "$(dirname "$0")/.." && pwd)"
core="$(cd "${1:?Pass the matching Songwalker Core checkout}" && pwd)"
scratch="$(mktemp -d "$sdk/.core-wasm.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
wasm-pack build "$core" --target web --out-dir "$scratch" --no-pack --no-opt
for file in songwalker_core.js songwalker_core.d.ts songwalker_core_bg.wasm songwalker_core_bg.wasm.d.ts; do
    cp "$scratch/$file" "$sdk/src/wasm/$file"
done
cd "$sdk"
npm run build
