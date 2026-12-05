#!/usr/bin/env bash
# ADR-35: release tag and deployment to the homeserver (mini PC).
#
#   homeserver-release.sh plan    prints tag=<branch>-<sha> and stack=dsl-<env>
#   homeserver-release.sh deploy  verifies both images, rechecks the branch head
#                                 and deploys via the forced SSH command
#
# Inputs come only from the GitHub Actions environment (GITHUB_REF, GITHUB_SHA),
# never interpolated into shell source. The only path to production is the
# forced command of user deployer (homelab-ctl -> homelab-apply); this script
# never touches a Docker socket of the target host.
set -euo pipefail
set +x

WEB_IMAGE=ghcr.io/schnielz/dream-stream-list
API_IMAGE=ghcr.io/schnielz/dream-stream-list-api
DEPLOY_TARGET=deployer@192.168.178.85
DEPLOY_KEY=/deployer/id_ed25519
DEPLOY_KNOWN_HOSTS=/deployer/known_hosts

fail() { echo "homeserver-release: $*" >&2; exit 1; }

[[ "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || fail 'GITHUB_SHA must be 40 lowercase hexadecimal characters.'
case "${GITHUB_REF:-}" in
  refs/heads/main) branch=main stack=dsl-prod ;;
  refs/heads/develop) branch=develop stack=dsl-staging ;;
  *) fail 'Only main (production) and develop (staging) are deployable.' ;;
esac
tag="$branch-$GITHUB_SHA"
[[ "$tag" =~ ^[a-z0-9._-]+$ && ${#tag} -le 128 ]] || fail 'Release tag does not match ^[a-z0-9._-]+$.'

case "${1:-}" in
  plan)
    printf 'tag=%s\nstack=%s\n' "$tag" "$stack"
    ;;
  deploy)
    # Both images of this commit must exist before the stack is switched.
    for image in "$WEB_IMAGE" "$API_IMAGE"; do
      docker buildx imagetools inspect "$image:$tag" >/dev/null || fail "Image $image:$tag is missing."
    done
    # A newer commit on the branch supersedes this run; its own run deploys.
    head="$(git ls-remote --exit-code --refs origin "refs/heads/$branch")" || fail "Cannot read remote $branch."
    if [[ "$head" != "$GITHUB_SHA"$'\t'"refs/heads/$branch" ]]; then
      echo "Superseded: $branch has moved past $GITHUB_SHA; skipping deployment."
      exit 0
    fi
    echo "Deploying $stack $tag"
    exec ssh -i "$DEPLOY_KEY" -o IdentitiesOnly=yes -o UserKnownHostsFile="$DEPLOY_KNOWN_HOSTS" \
      -o StrictHostKeyChecking=yes -o BatchMode=yes "$DEPLOY_TARGET" "deploy $stack $tag"
    ;;
  *)
    fail 'usage: homeserver-release.sh plan|deploy'
    ;;
esac
