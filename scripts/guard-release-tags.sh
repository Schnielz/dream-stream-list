#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || exit 1
for repo in dream-stream-list dream-stream-list-api; do
  image="ghcr.io/schnielz/${repo}:sha-${GITHUB_SHA}"
  if docker buildx imagetools inspect "$image" >/dev/null 2>&1; then
    echo "Tag exists; refusing overwrite: $image" >&2
    exit 1
  fi
  # No current response is trusted as proof of absence. This includes both
  # ambiguous failures and 'manifest unknown' until authenticated GHCR
  # behavior is verified for both existing and missing tags.
  echo "Cannot establish commit tag absence; refusing publication: $image" >&2
  exit 1
done
