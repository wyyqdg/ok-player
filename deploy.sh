#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '部署失败：%s\n' "$1" >&2
  exit 1
}

usage() {
  printf '%s\n' '用法：bash deploy.sh [--update|--status]' \
    '默认：部署当前检出版本，首次自动生成 .env，保留已有配置和数据。' \
    '--status：仅检查当前 Compose 服务、端口和面板健康状态。' \
    '--update：先快进更新当前分支，再按仓库锁定的子模块版本部署。'
}

check_health() {
  local address response
  address=$(docker compose port ok-player 8787) || fail '未找到面板端口，请检查 docker compose ps。'
  [[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]] || fail '无法确认本机端口，请检查 docker compose ps。'
  response=$(curl --noproxy '*' -fsS --max-time 10 "http://$address/healthz") || fail '面板健康检查失败，请检查容器日志。'
  [[ $response == '{"ok":true}' ]] || fail '面板健康响应异常，请检查端口映射。'
  printf '%s' "$address"
}

main() {
  if (( $# > 1 )); then usage >&2; exit 2; fi
  case "${1:-}" in
    -h|--help) usage; exit 0 ;;
    ''|--update|--status) ;;
    *) usage >&2; exit 2 ;;
  esac

  cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
  for tool in git docker curl; do
    command -v "$tool" >/dev/null || fail "请先安装 $tool"
  done
  [[ -f docker-compose.yml && -f .gitmodules ]] || fail '请在完整的 OK Player 仓库中运行。'
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail '请用 git clone 下载仓库，不要使用 ZIP。'
  docker compose version >/dev/null 2>&1 || fail '请安装 Docker Compose v2。'
  docker info >/dev/null 2>&1 || fail '请启动 Docker，并确认当前用户可访问 Docker。'

  local changes secret address
  unset PANEL_SECRET
  if [[ ${1:-} == --status ]]; then
    [[ -f .env && ! -L .env && -r .env ]] || fail '请确认原 .env 存在且可读。'
    docker compose config --quiet || fail '请检查 .env 和 Compose 配置。'
    address=$(check_health)
    printf '面板健康：http://%s/（不检查账号和平台状态）\n' "$address"
    return
  fi
  docker compose up --help | grep -q -- '--wait' || fail '请升级 Docker Compose，需支持 up --wait。'
  if [[ -e backend-api/.git ]]; then
    changes=$(git -C backend-api status --porcelain)
    [[ -z "$changes" ]] || fail 'backend-api 有本地改动，请先保存。'
  fi
  if [[ ${1:-} == --update ]]; then
    [[ -f .env && ! -L .env ]] || fail '更新前请先恢复原 .env。'
    changes=$(git status --porcelain --ignore-submodules=none)
    [[ -z "$changes" ]] || fail '仓库有本地改动，请先保存再更新。'
    git pull --ff-only --no-recurse-submodules
    exec bash ./deploy.sh
  fi

  git submodule sync -- backend-api
  git submodule update --init --recursive --checkout -- backend-api
  [[ -f backend-api/package.json ]] || fail '接口子模块不完整，请检查 GitHub 连接后重试。'
  [[ ! -L .env ]] || fail '请使用普通 .env 文件，不要使用符号链接。'
  if [[ ! -e .env ]]; then
    command -v openssl >/dev/null || fail '首次生成管理密钥需要 OpenSSL。'
    secret=$(openssl rand -hex 32)
    [[ $secret =~ ^[0-9a-f]{64}$ ]] || fail '生成管理密钥失败。'
    (umask 077; set -C; printf 'PANEL_SECRET=%s\n' "$secret" > .env)
    unset secret
    printf '%s\n' '已生成私有 .env，请妥善备份。'
  fi
  [[ -f .env && -r .env ]] || fail '请检查 .env 文件和读取权限。'
  chmod 600 .env
  docker compose config --quiet || fail '请检查 .env 中的 PANEL_SECRET 和 Compose 配置。'
  docker compose up -d --build --wait || fail '构建或启动失败，请查看 docker compose logs --tail=80 ok-player。'
  address=$(check_health)
  printf '部署成功：http://%s/（仅服务器本机）\n' "$address"
  printf '在自己电脑运行：ssh -N -L 8787:%s 用户名@服务器地址\n' "$address"
  printf '%s\n' '打开 http://127.0.0.1:8787，用服务器 .env 中的 PANEL_SECRET 登录。请勿公开密钥。'
}

main "$@"
