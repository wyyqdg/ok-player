#!/bin/bash
# 网易云音乐 API 工具 - 启动脚本
# 后端 (3000) + 前端 (5173)

set -e

LOG_DIR="/workspace/logs"
mkdir -p "$LOG_DIR"

echo "=========================================="
echo "  网易云音乐 API 工具 - 启动服务"
echo "=========================================="

# 启动前先同步上游 backend-api 更新
echo "[0/3] 检查上游 backend-api 更新..."
bash /workspace/auto-update-backend-api.sh

# 拉起后台自动更新守护（每 30 分钟检查一次，若已运行则跳过）
if ! pgrep -f "auto-update-backend-api-watcher.sh" >/dev/null 2>&1; then
  nohup bash /workspace/auto-update-backend-api-watcher.sh > /workspace/logs/backend-autoupdate-watcher.log 2>&1 &
  echo "  自动更新守护已启动"
fi

# 清理所有旧进程
echo "[1/3] 清理旧进程..."
pkill -f "node app.js" 2>/dev/null || true
pkill -f "vite" 2>/dev/null || true
pkill -f "node.*vite" 2>/dev/null || true
sleep 2

# 确认端口释放
for port in 3000 5173; do
  while lsof -i :$port -t >/dev/null 2>&1; do
    echo "  等待端口 $port 释放..."
    sleep 1
  done
done

# 启动后端
echo "[2/3] 启动后端 API 服务 (端口 3000)..."
cd /workspace/backend-api
nohup node app.js > "$LOG_DIR/backend.log" 2>&1 &
BACKEND_PID=$!
echo "  后端 PID: $BACKEND_PID"

# 等待后端启动
sleep 2

# 启动前端
echo "[3/3] 启动前端开发服务器 (端口 5173)..."
cd /workspace/frontend
nohup node ./node_modules/vite/bin/vite.js --host 0.0.0.0 --port 5173 > "$LOG_DIR/frontend.log" 2>&1 &
FRONTEND_PID=$!
echo "  前端 PID: $FRONTEND_PID"

# 等待前端启动
sleep 3

echo ""
echo "=========================================="
echo "  服务启动完成!"
echo "=========================================="
echo "  后端 API:  http://0.0.0.0:3000"
echo "  前端预览:  http://0.0.0.0:5173"
echo "=========================================="
echo ""
echo "日志文件:"
echo "  后端: $LOG_DIR/backend.log"
echo "  前端: $LOG_DIR/frontend.log"
echo ""
echo "进程已后台运行，关闭终端后仍保持运行。"
echo "使用以下命令停止服务:"
echo "  bash /workspace/stop.sh"
