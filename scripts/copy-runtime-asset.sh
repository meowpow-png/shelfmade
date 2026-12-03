#!/usr/bin/env bash
set -euo pipefail

event="${1:?Usage: copy-runtime-asset.sh <event> <path>}"
src_path="${2:?Usage: copy-runtime-asset.sh <event> <path>}"

# chokidar-cli reports unlinkDir as an absolute path, everything else relative to cwd
src_path="${src_path#"$PWD"/}"
dest_path="dist${src_path#src}"

case "$event" in
  unlink)
    rm -f "$dest_path"
    # chokidar-cli can report a directory's unlinkDir before its last file's unlink,
    # so prune here too rather than relying solely on that event
    rmdir "$(dirname "$dest_path")" 2>/dev/null || true
    ;;
  unlinkDir)
    rmdir "$dest_path" 2>/dev/null || true
    ;;
  addDir)
    mkdir -p "$dest_path"
    ;;
  *)
    mkdir -p "$(dirname "$dest_path")"
    cp "$src_path" "$dest_path"
    ;;
esac
