#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '原生部署失败：%s\n' "$1" >&2
  exit 1
}

usage() {
  printf '%s\n' '用法：bash deploy-native.sh [--update|--status]' \
    '默认：构建当前提交并启用用户级 systemd 服务，不需要 Docker。' \
    '--update：快进当前分支，再执行新版原生部署脚本。' \
    '--status：只读检查当前用户的服务与回环健康端点。'
}

check_health() {
  local response
  systemctl --user is-active --quiet "$service" || return 1
  response=$(curl -q --noproxy '*' -fsS --max-time 3 "http://127.0.0.1:$port/healthz" 2>/dev/null) || return 1
  [[ $response == '{"ok":true}' ]] && systemctl --user is-active --quiet "$service"
}

check_unit() {
  [[ ! -L $unit ]] || fail '拒绝覆盖服务文件的符号链接。'
  if [[ -e $unit ]]; then
    [[ -f $unit ]] && grep -Fxq "WorkingDirectory=$root" "$unit" &&
      grep -Eq '^ExecStart=[^ ]+ \.native/release\.[a-zA-Z0-9]{8}/scripts/native\.cjs$' "$unit" ||
      fail '同名服务已存在且不属于此目录，请先核对原部署。'
  fi
}

remove_release() {
  local target=$1
  if [[ $target =~ ^\.native/release\.[a-zA-Z0-9]{8}$ && -d $target && ! -L $target && ! -L .native ]]; then
    rm -rf -- "$target"
  fi
}

build_release() {
  git archive HEAD package.json package-lock.json lib scripts/server.cjs scripts/native.cjs frontend | tar -x -C "$release"
  mkdir "$release/backend-api"
  git -C backend-api archive HEAD package.json pnpm-lock.yaml pnpm-workspace.yaml generateConfig.js data/china_ip_ranges.txt module util plugins | tar -x -C "$release/backend-api"
  (
    cd "$release"
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund
    npm --prefix frontend ci --include=dev --ignore-scripts --no-audit --no-fund
    npm run build
    [[ -s frontend/dist/index.html ]] || fail '前端构建产物缺失。'
    cd backend-api
    npm exec --yes --ignore-scripts --package=pnpm@12.31.0 -- pnpm install --prod --frozen-lockfile --ignore-scripts
  )
  node -e 'require("./" + process.argv[1] + "/lib/panel/server")' "$release"
}

publish() {
  local previous='' pending
  if [[ -f $unit ]]; then
    previous=$(sed -n 's|^ExecStart=[^ ]* \(\.native/release\.[a-zA-Z0-9]*\)/scripts/native.cjs$|\1|p' "$unit")
  fi
  mkdir -p -- "$unit_dir"
  pending=$(mktemp "$unit_dir/.ok-player.XXXXXXXX")
  cat > "$pending" <<EOF
[Unit]
Description=NetEase Cloud Music management panel

[Service]
Type=exec
WorkingDirectory=$root
ExecStart=$node_path $release/scripts/native.cjs
Environment=PROJECT_FFMPEG_PATH=$ffmpeg_path
UMask=0077
NoNewPrivileges=yes
Restart=on-failure
RestartSec=5s
TimeoutStopSec=25s

[Install]
WantedBy=default.target
EOF
  mv -fT -- "$pending" "$unit"
  trap - EXIT
  systemctl --user daemon-reload
  systemctl --user enable "$service"
  systemctl --user restart "$service"
  for attempt in {1..20}; do
    sleep 1
    if check_health; then
      if [[ -n $previous && $previous != "$release" ]]; then remove_release "$previous"; fi
      printf '原生部署成功：http://127.0.0.1:%s/（仅服务器本机）\n' "$port"
      printf '%s\n' '请在私密终端查看 .env 中的 PANEL_SECRET，勿公开密钥。'
      return
    fi
    systemctl --user is-active --quiet "$service" || break
  done
  fail '健康检查未通过，请查看 journalctl --user -u ok-player.service -n 80。'
}

if (( $# > 1 )); then usage >&2; exit 2; fi
case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  ''|--update|--status) ;;
  *) usage >&2; exit 2 ;;
esac
cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")"
root=$PWD
service=ok-player.service
unit_dir=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
unit=$unit_dir/$service
[[ $(uname -s) == Linux && $(id -u) != 0 ]] || fail '请在 Linux 使用普通用户登录，不要使用 root 或 sudo 运行脚本。'
for tool in systemctl node curl; do
  command -v "$tool" >/dev/null || fail "缺少 $tool，请参考 README 安装依赖。"
done
systemctl --user show -p Version --value >/dev/null || fail '无法连接用户级 systemd，请通过 SSH 直接登录部署用户。'
check_unit
[[ ! -L .env && ( ! -e .env || -f .env ) ]] || fail '请使用普通 .env 文件。'
if [[ ${1:-} == --status ]]; then
  [[ -f $unit && -r .env ]] || fail '未找到原生服务或 .env。'
  port=$(node scripts/native.cjs --port)
  check_health || fail '服务未运行或健康响应异常。'
  printf '面板健康：http://127.0.0.1:%s/（不检查账号和平台状态）\n' "$port"
  exit 0
fi

for tool in git tar npm flock ffmpeg loginctl; do
  command -v "$tool" >/dev/null || fail "缺少 $tool，请参考 README 安装依赖。"
done
node_path=$(type -P node)
ffmpeg_path=$(type -P ffmpeg)
for location in "$root" "$node_path" "$ffmpeg_path"; do
  [[ $location =~ ^/[a-zA-Z0-9_./-]+$ ]] || fail '请使用仅含英文、数字、点、下划线或短横线的绝对路径。'
done
node -e 'process.exit(Number(process.versions.node.split(".")[0]) === 24 ? 0 : 1)' || fail '请使用 Node.js 24 LTS。'
[[ $(loginctl show-user "$(id -u)" -p Linger --value) == yes ]] || fail '请先执行 sudo loginctl enable-linger "$(id -un)"，确保退出登录后服务仍运行。'
[[ -f .gitmodules && -f scripts/native.cjs ]] || fail '请用 git clone 下载完整仓库。'
[[ ! -L .native && ! -L data ]] || fail '请勿将 .native 或 data 指向符号链接。'
mkdir -p .native
exec 9>.native/deploy.lock
flock -n 9 || fail '另一个部署正在执行。'
changes=$(git status --porcelain --ignore-submodules=all)
[[ -z $changes ]] || fail '仓库有本地改动，请先保存再部署。'
if [[ -e backend-api/.git ]]; then
  changes=$(git -C backend-api status --porcelain)
  [[ -z $changes ]] || fail 'backend-api 有本地改动，请先保存。'
fi
if [[ ${1:-} == --update ]]; then
  [[ -f $unit && -f .env ]] || fail '更新需要原生服务和原 .env。首次部署请去掉 --update。'
  git pull --ff-only --no-recurse-submodules
  exec 9>&-
  exec bash ./deploy-native.sh
fi
if [[ ! -e .env ]]; then
  [[ ! -e $unit && ! -e data/panel.sqlite ]] || fail '请先恢复原 .env，避免替换管理密钥。'
  secret=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
  [[ $secret =~ ^[0-9a-f]{64}$ ]] || fail '生成管理密钥失败。'
  (set -C; printf 'PANEL_SECRET=%s\n' "$secret" > .env)
  unset secret
fi
chmod 600 .env
port=$(node scripts/native.cjs --port)
if [[ ! -e $unit ]] || ! systemctl --user is-active --quiet "$service"; then
  node scripts/native.cjs --check-port || fail "无法监听 127.0.0.1:$port，请检查端口占用，勿同时运行两套面板。"
fi
mkdir -p data
chmod 700 data
git submodule sync -- backend-api
git submodule update --init --recursive --checkout -- backend-api
release=$(mktemp -d .native/release.XXXXXXXX)
trap 'remove_release "$release"' EXIT
build_release
publish
