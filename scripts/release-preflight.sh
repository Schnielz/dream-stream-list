#!/usr/bin/env bash
set -euo pipefail

# Values enter via environment, never interpolated into shell source.
[[ "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || { echo 'Workflow SHA must be 40 lowercase hexadecimal characters.' >&2; exit 1; }
main_ref="$(git ls-remote --exit-code --refs origin refs/heads/main)" || { echo 'Cannot read remote main.' >&2; exit 1; }
[[ "$main_ref" == "$GITHUB_SHA"$'\t'refs/heads/main ]] || { echo 'Remote main differs from workflow SHA.' >&2; exit 1; }
git ls-remote --exit-code --refs origin refs/heads/deploy >/dev/null || { echo 'Existing remote deploy branch required.' >&2; exit 1; }
