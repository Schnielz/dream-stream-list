#!/usr/bin/env bash
set -euo pipefail
set +x
exec python3 -I "$(dirname "$0")/guard-release-tags.py"
