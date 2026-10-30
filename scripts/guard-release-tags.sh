#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || exit 1
bootstrap=false
if [[ "${GITHUB_EVENT_NAME:-}" == workflow_dispatch ]]; then
  [[ "${GITHUB_ACTOR:-}" == Schnielz && "${GITHUB_RUN_ATTEMPT:-}" == 1 && "${REVIEWED_SHA:-}" == "$GITHUB_SHA" && "${BOOTSTRAP_CONFIRMATION:-}" == 'ABSENT dream-stream-list dream-stream-list-api' ]] || { echo 'Bootstrap authorization invalid.' >&2; exit 1; }
  [[ "${GITHUB_REPOSITORY:-}" == Schnielz/dream-stream-list && "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ ]] || exit 1
  prior="$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/workflows/container.yaml/runs?per_page=100&event=workflow_dispatch" --jq ".workflow_runs[] | select(.head_sha == \"$GITHUB_SHA\" and (.id | tostring) != \"$GITHUB_RUN_ID\") | .id")" || { echo 'Cannot verify dispatch history.' >&2; exit 1; }
  [[ -z "$prior" ]] || { echo 'Another dispatch exists for this SHA; refusing bootstrap.' >&2; exit 1; }
  bootstrap=true
else
  exit 1
fi
for repo in dream-stream-list dream-stream-list-api; do
  tags=("sha-$GITHUB_SHA")
  if "$bootstrap"; then tags+=(stable); fi
  for tag in "${tags[@]}"; do
    image="ghcr.io/schnielz/${repo}:${tag}"
    if output=$(docker buildx imagetools inspect "$image" 2>&1); then
      echo "Tag exists; refusing overwrite: $image" >&2; exit 1
    elif ! printf '%s' "$output" | grep -qi 'manifest unknown'; then
      if ! "$bootstrap"; then echo 'Cannot establish commit tag absence; refusing publication.' >&2; exit 1; fi
      echo "Bootstrap relies on owner's independent package-absence confirmation for $image; registry inspection inconclusive." >&2
    fi
  done
done
