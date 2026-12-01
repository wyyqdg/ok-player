#!/usr/bin/env bash

service_scripts_run() {
  local action="$1"
  shift
  local project_dir
  project_dir="$(dirname -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")")"
  command -v node >/dev/null || { printf '%s\n' 'MISSING_TOOL: Node.js 22 is required.' >&2; return 1; }
  command -v flock >/dev/null || { printf '%s\n' 'MISSING_TOOL: flock is required.' >&2; return 1; }
  export GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_MERGE_AUTOEDIT=no
  umask 077
  exec node "$project_dir/lib/service-processes.cjs" "$action" "$project_dir" "$@"
}
