#!/usr/bin/env bash
set -euo pipefail

event="${1:?Usage: copy-runtime-asset.sh <event> <path>}"
src_path="${2:?Usage: copy-runtime-asset.sh <event> <path>}"
dest_path="dist${src_path#src}"

if [ "$event" = "unlink" ]; then
  rm -f "$dest_path"
else
  mkdir -p "$(dirname "$dest_path")"
  cp "$src_path" "$dest_path"
fi
