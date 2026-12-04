#!/usr/bin/env bash
set -euo pipefail
[[ $(id -u) -eq 0 && $# -eq 1 && "$1" =~ ^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$ ]] || exit 2
app=/home/tahir/opencode-gateway
account="$(systemctl show opencode-gateway.service --property=User --value)"
[[ -n "$account" && "$account" != root && -r "$app/.env" ]] || exit 3
exec systemd-run --wait --pipe --collect --quiet --uid="$account" \
    --property="EnvironmentFile=$app/.env" \
    --property="WorkingDirectory=$app/backend" \
    --property=RuntimeMaxSec=100 \
    --setenv="PYTHONPATH=$app/backend" \
    "$app/.venv/bin/python" /home/tahir/preview-activation/backend/scripts/prepare_preview_packages.py "$1"
