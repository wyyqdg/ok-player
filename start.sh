#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")"
if [[ $# == 0 || ( $# == 1 && "$1" == panel ) ]]; then
  cd "$SCRIPT_DIR"
  exec docker compose up --build -d
fi
if [[ "$1" == --dev ]]; then shift; fi
source "$SCRIPT_DIR/lib/service-processes.sh"
service_scripts_run start "$@"
