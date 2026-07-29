#!/bin/bash
# 网易云音乐 API 工具 - 停止脚本

echo "停止所有服务..."

# 获取并杀死所有相关进程
pkill -f "node app.js" 2>/dev/null && echo "  后端已停止" || echo "  后端未运行"
pkill -f "vite" 2>/dev/null && echo "  前端已停止" || echo "  前端未运行"

# 确认端口释放
sleep 2
for port in 3000 5173; do
  if lsof -i :$port -t >/dev/null 2>&1; then
    echo "  端口 $port 仍有进程，强制释放..."
    fuser -k $port/tcp 2>/dev/null || true
  fi
done

echo "所有服务已停止"
