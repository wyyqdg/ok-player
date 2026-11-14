#!/bin/bash
# 自动同步 backend-api submodule 到上游 api-enhanced 最新版
# 逻辑：fetch 上游 → 有更新则 merge（保留本地增强提交）→ 更新主项目引用并提交 → 写日志

set -e

MAIN_DIR="/workspace"
SUBMOD_DIR="$MAIN_DIR/backend-api"
LOG_DIR="$MAIN_DIR/logs"
LOG_FILE="$LOG_DIR/backend-autoupdate.log"
UPSTREAM_REMOTE="https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced.git"
UPSTREAM_BRANCH="main"

mkdir -p "$LOG_DIR"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >> "$LOG_FILE"
}

cd "$SUBMOD_DIR"

git fetch --unshallow "$UPSTREAM_REMOTE" "$UPSTREAM_BRANCH" 2>/dev/null || git fetch "$UPSTREAM_REMOTE" "$UPSTREAM_BRANCH"

LOCAL_HEAD=$(git rev-parse HEAD)
REMOTE_HEAD=$(git rev-parse FETCH_HEAD)

if [ "$LOCAL_HEAD" = "$REMOTE_HEAD" ]; then
  log "no update, already at $REMOTE_HEAD"
  exit 0
fi

log "upstream update detected: $LOCAL_HEAD -> $REMOTE_HEAD"
git log --oneline "$LOCAL_HEAD..$REMOTE_HEAD" >> "$LOG_FILE"

if git merge "$REMOTE_HEAD" --no-edit; then
  NEW_HEAD=$(git rev-parse HEAD)
  log "merged OK, new head: $NEW_HEAD"
else
  log "merge conflict, please resolve manually in $SUBMOD_DIR"
  exit 1
fi

cd "$MAIN_DIR"
git add backend-api
git commit -m "chore: auto-sync backend-api to upstream $REMOTE_HEAD" >> "$LOG_FILE" 2>&1 || log "main repo commit skipped (nothing staged or hook failed)"
log "sync done"
