#!/bin/bash
# 后台守护：定期检查上游 api-enhanced 更新并自动同步
# 每 30 分钟运行一次 auto-update-backend-api.sh

INTERVAL=${AUTO_UPDATE_INTERVAL:-1800}

echo "[$(date '+%Y-%m-%d %H:%M:%S')] backend-api auto-update watcher started, interval=${INTERVAL}s"

while true; do
  bash /workspace/auto-update-backend-api.sh
  sleep "$INTERVAL"
done
