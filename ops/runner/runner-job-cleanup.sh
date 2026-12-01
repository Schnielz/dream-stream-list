#!/usr/bin/env bash
# RETIRED (ADR-35, 2026-11-30): the Pi runner is no longer used; kept for reference only.
# Job-started/-completed hook for the self-hosted runner (ADR-26).
# Runs as the unprivileged runner user against its OWN rootless Docker daemon,
# so pruning never touches the production stack. Never fails the job.
set -u

# Leftover smoke-test containers, networks and volumes of aborted runs.
docker ps -aq --filter 'name=^dsl-smoke-' | xargs -r docker rm -f >/dev/null 2>&1
docker network ls -q --filter 'name=^dsl-smoke-' | xargs -r docker network rm >/dev/null 2>&1
docker volume ls -q --filter 'name=^dsl-smoke-' | xargs -r docker volume rm >/dev/null 2>&1

# Buildx builders and their state volumes. setup-buildx removes its own on
# success; after a cancelled or timed-out job they remain (even running). With a
# single runner no other job can be using them at a job boundary.
docker ps -aq --filter 'name=^buildx_buildkit_' | xargs -r docker rm -f >/dev/null 2>&1
docker volume ls -q --filter 'name=^buildx_buildkit_' | xargs -r docker volume rm >/dev/null 2>&1

docker container prune -f >/dev/null 2>&1
docker image prune -f >/dev/null 2>&1
docker builder prune -f --filter until=72h >/dev/null 2>&1

# No registry credentials survive between jobs.
docker logout ghcr.io >/dev/null 2>&1

# Disk guard: below 10 GB free, drop all unused CI images and caches.
avail_kb="$(df --output=avail -k "${HOME:-/}" 2>/dev/null | tail -1)"
if [[ "${avail_kb:-0}" =~ ^[0-9]+$ ]] && (( avail_kb < 10 * 1024 * 1024 )); then
  docker system prune -af >/dev/null 2>&1
fi
exit 0
