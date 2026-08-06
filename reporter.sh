#!/bin/bash
# Monitor every 10 minutes, report to status page, kill on error

STATUS_URL="http://localhost:8001"
MONITOR_LOG="/tmp/reporter.log"

while true; do
  sleep 600
  
  # Check if listen-loop is running
  if ! pgrep -f "node.*listen-loop" > /dev/null; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] listen-loop 已停止，终止监控" >> "$MONITOR_LOG"
    # Kill backend-api and frontend too
    pkill -f "node.*app.js" 2>/dev/null
    pkill -f "node.*vite" 2>/dev/null
    pkill -f "node.*monitor" 2>/dev/null
    exit 1
  fi

  # Check status page
  STATUS=$(curl -s "$STATUS_URL" 2>/dev/null)
  if echo "$STATUS" | grep -q "已停止"; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] 播放已停止，终止所有进程" >> "$MONITOR_LOG"
    pkill -f "node.*listen-loop" 2>/dev/null
    pkill -f "node.*app.js" 2>/dev/null
    pkill -f "node.*vite" 2>/dev/null
    pkill -f "node.*monitor" 2>/dev/null
    exit 1
  fi

  # Report current status
  PLAYED=$(echo "$STATUS" | grep -oP '已播放[^<]*' | head -1)
  SONG=$(echo "$STATUS" | grep -oP '正在播放[^<]*' | head -1)
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] 正常 - $PLAYED | $SONG" >> "$MONITOR_LOG"
done
