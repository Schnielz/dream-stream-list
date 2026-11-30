#!/usr/bin/env bash
# RETIRED (ADR-35, 2026-11-30): the Pi runner is no longer used; kept for reference only.
# Installs the Dream Stream self-hosted GitHub Actions runner on the Pi 5 (ADR-26).
#
# Run on the Pi HOST (not in a container) as root:
#   sudo bash ops/runner/install-pi-runner.sh            # install / repair
#   sudo bash ops/runner/install-pi-runner.sh --check    # preflight only, no changes
#
# Isolation model: dedicated unprivileged user with its OWN rootless Docker
# daemon. The user is never added to the `docker` group and cannot reach the
# production Docker socket. Runner and rootless dockerd run as systemd *user*
# services, so a single slice limit caps all CI load.
#
# The registration token is read silently from the terminal (or RUNNER_TOKEN).
# It is single use, valid for about one hour and never written to disk by this
# script. Re-running is idempotent; an already configured runner is kept.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/Schnielz/dream-stream-list}"
RUNNER_USER="${RUNNER_USER:-gha-runner}"
RUNNER_BASE="${RUNNER_BASE:-/mnt/usb1/github-runner}"
RUNNER_NAME="${RUNNER_NAME:-pi5-dsl}"
RUNNER_LABELS="${RUNNER_LABELS:-dsl-pi}"
CI_CPU_QUOTA="${CI_CPU_QUOTA:-300%}"      # 3 of 4 cores
CI_MEMORY_HIGH="${CI_MEMORY_HIGH:-3G}"    # throttling starts here
CI_MEMORY_MAX="${CI_MEMORY_MAX:-4G}"      # hard cap (OOM inside CI only)
CI_SWAP_MAX="${CI_SWAP_MAX:-2G}"          # keeps CI from flooding the shared SSD swap
MIN_FREE_GB="${MIN_FREE_GB:-15}"
E2E_PORTS=(4173 4174)

CHECK_ONLY=false
[[ "${1:-}" == "--check" ]] && CHECK_ONLY=true

log()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWARN:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOME_DIR="$RUNNER_BASE"
RUNNER_DIR="$HOME_DIR/runner"

# ---------------------------------------------------------------- preflight
preflight() {
  log "Preflight"
  [[ $EUID -eq 0 ]] || die "Bitte als root ausführen (sudo)."
  [[ "$(uname -m)" == "aarch64" ]] || die "Nur für ARM64 (aarch64) gedacht, gefunden: $(uname -m)."
  [[ -f /.dockerenv ]] && die "Läuft in einem Container. Das Skript gehört auf den Pi-Host."
  # shellcheck disable=SC1091
  . /etc/os-release
  [[ "${ID:-}" == "debian" || "${ID_LIKE:-}" == *debian* ]] || die "Nur Debian/Raspberry Pi OS unterstützt (gefunden: ${PRETTY_NAME:-?})."
  log "System: ${PRETTY_NAME:-?}, Kernel $(uname -r)"

  command -v docker >/dev/null || die "Docker fehlt auf dem Host."
  command -v systemctl >/dev/null || die "systemd fehlt."
  grep -qw memory /sys/fs/cgroup/cgroup.controllers 2>/dev/null \
    || die "cgroup-v2-Memory-Controller fehlt (Kernel-cmdline prüfen); CI-Containerlimits würden fehlschlagen."

  local parent free_gb
  parent="$RUNNER_BASE"; while [[ ! -d "$parent" ]]; do parent="$(dirname "$parent")"; done
  [[ "$(findmnt -no SOURCE --target "$parent")" == /dev/mmcblk* ]] \
    && die "$RUNNER_BASE liegt auf der SD-Karte. Bitte RUNNER_BASE auf die SSD legen."
  free_gb=$(( $(df --output=avail -k "$parent" | tail -1) / 1024 / 1024 ))
  if [[ ! -d "$RUNNER_DIR" ]] && (( free_gb < MIN_FREE_GB )); then
    die "Nur ${free_gb} GB frei unter $parent, benötigt mindestens ${MIN_FREE_GB} GB."
  fi
  log "Freier Speicher unter $parent: ${free_gb} GB"

  # The runner home sits next to other SSD data; it must not be able to read it.
  local exposed
  exposed="$(find "$(dirname "$RUNNER_BASE")" -mindepth 1 -maxdepth 1 -perm /005 ! -path "$RUNNER_BASE" 2>/dev/null || true)"
  [[ -z "$exposed" ]] || warn "Für alle Benutzer lesbar (also auch für $RUNNER_USER): ${exposed//$'\n'/ }. Ggf. 'chmod o-rwx' setzen."

  local swap_mb
  swap_mb=$(( $(awk '/SwapTotal/ {print $2}' /proc/meminfo) / 1024 ))
  (( swap_mb >= 2048 )) || warn "Nur ${swap_mb} MB Swap. Empfohlen: >= 4 GB Swap auf der SSD (siehe docs/operations/SELF-HOSTED-RUNNER.md)."

  local port
  for port in "${E2E_PORTS[@]}"; do
    if ss -Htln "sport = :$port" | grep -q .; then
      die "Port $port ist belegt; die E2E-Tests im Runner benötigen 127.0.0.1:$port."
    fi
  done

  if id "$RUNNER_USER" >/dev/null 2>&1 && id -nG "$RUNNER_USER" | tr ' ' '\n' | grep -qx docker; then
    die "$RUNNER_USER ist Mitglied der Gruppe docker (Produktiv-Socket). Bitte entfernen: gpasswd -d $RUNNER_USER docker"
  fi
  log "Preflight ok"
}

# ------------------------------------------------------------- host packages
install_packages() {
  log "Pakete installieren"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends \
    ca-certificates curl git jq python3 xz-utils tar gzip build-essential \
    uidmap dbus-user-session slirp4netns iptables iproute2 gh >/dev/null
  if ! command -v dockerd-rootless-setuptool.sh >/dev/null; then
    apt-get install -y -qq docker-ce-rootless-extras >/dev/null 2>&1 \
      || apt-get install -y -qq rootlesskit >/dev/null 2>&1 || true
  fi
  command -v dockerd-rootless-setuptool.sh >/dev/null \
    || die "dockerd-rootless-setuptool.sh nicht gefunden (Paket docker-ce-rootless-extras aus dem Docker-Repo installieren)."
  docker compose version >/dev/null 2>&1 || die "docker compose Plugin fehlt."
  docker buildx version >/dev/null 2>&1 || die "docker buildx Plugin fehlt."
}

# ------------------------------------------------------------------- user
create_user() {
  if ! id "$RUNNER_USER" >/dev/null 2>&1; then
    log "Benutzer $RUNNER_USER anlegen (Home $HOME_DIR)"
    mkdir -p "$(dirname "$HOME_DIR")"
    useradd --create-home --home-dir "$HOME_DIR" --shell /usr/sbin/nologin "$RUNNER_USER"
  fi
  chmod 750 "$HOME_DIR"
  local file start
  for file in /etc/subuid /etc/subgid; do
    grep -q "^$RUNNER_USER:" "$file" && continue
    # Next free range after all existing ones (useradd normally allocates one already).
    start="$(awk -F: 'BEGIN {m = 100000} {e = $2 + $3; if (e > m) m = e} END {print m}' "$file")"
    if [[ "$file" == /etc/subuid ]]; then
      usermod --add-subuids "$start-$((start + 65535))" "$RUNNER_USER"
    else
      usermod --add-subgids "$start-$((start + 65535))" "$RUNNER_USER"
    fi
  done
}

# ------------------------------------------------- cgroups + resource limits
configure_limits() {
  local uid; uid="$(id -u "$RUNNER_USER")"
  log "cgroup-Delegation und CI-Limits (user-$uid.slice)"
  # Delegation is required so rootless containers may set --memory/--cpus/--pids-limit.
  local delegate=/etc/systemd/system/user@.service.d/delegate.conf
  local wanted=$'[Service]\nDelegate=cpu cpuset io memory pids'
  local restart_user_manager=false
  mkdir -p "$(dirname "$delegate")"
  if [[ "$(cat "$delegate" 2>/dev/null)" != "$wanted" ]]; then
    printf '%s\n' "$wanted" > "$delegate"
    restart_user_manager=true
  fi
  mkdir -p "/etc/systemd/system/user-$uid.slice.d"
  cat > "/etc/systemd/system/user-$uid.slice.d/50-dsl-ci-limits.conf" <<EOF
# Dream Stream CI runner (ADR-26): caps runner, rootless dockerd and CI containers.
[Slice]
CPUQuota=$CI_CPU_QUOTA
CPUWeight=50
IOWeight=50
MemoryHigh=$CI_MEMORY_HIGH
MemoryMax=$CI_MEMORY_MAX
MemorySwapMax=$CI_SWAP_MAX
EOF
  systemctl daemon-reload
  [[ -f "/var/lib/systemd/linger/$RUNNER_USER" ]] || restart_user_manager=true
  loginctl enable-linger "$RUNNER_USER"
  # Restarting user@UID stops the runner and any running job, so only do it
  # when the delegation drop-in or lingering actually changed.
  if $restart_user_manager; then
    systemctl restart "user@$uid.service"
  fi
  for _ in $(seq 1 20); do [[ -S "/run/user/$uid/bus" ]] && break; sleep 0.5; done
  [[ -S "/run/user/$uid/bus" ]] || die "User-Bus /run/user/$uid/bus nicht verfügbar."
}

as_runner() {
  local uid; uid="$(id -u "$RUNNER_USER")"
  ( cd "$HOME_DIR" && runuser -u "$RUNNER_USER" -- env \
      HOME="$HOME_DIR" XDG_RUNTIME_DIR="/run/user/$uid" \
      DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" \
      PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" "$@" )
}

# --------------------------------------------------------- rootless docker
setup_rootless_docker() {
  local uid; uid="$(id -u "$RUNNER_USER")"
  log "Rootless Docker für $RUNNER_USER"
  if [[ ! -S "/run/user/$uid/docker.sock" ]]; then
    as_runner dockerd-rootless-setuptool.sh install >/dev/null
  fi
  as_runner systemctl --user enable --now docker.service
  for _ in $(seq 1 30); do [[ -S "/run/user/$uid/docker.sock" ]] && break; sleep 1; done
  as_runner env DOCKER_HOST="unix:///run/user/$uid/docker.sock" docker info --format '{{.SecurityOptions}}' \
    | grep -q rootless || die "Rootless-Docker-Daemon antwortet nicht als rootless."
}

# ------------------------------------------------------------- runner binary
install_runner_binary() {
  if [[ -x "$RUNNER_DIR/run.sh" ]]; then
    log "Runner-Binärdateien vorhanden (Selbstaktualisierung übernimmt Updates)"
    return
  fi
  log "Aktuellen GitHub-Actions-Runner laden und prüfen"
  local tmp release version sha asset
  tmp="$(mktemp -d)"
  release="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest)"
  version="$(jq -r '.tag_name | ltrimstr("v")' <<<"$release")"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Runner-Version nicht lesbar."
  sha="$(jq -r '.body' <<<"$release" | sed -n 's/.*<!-- BEGIN SHA linux-arm64 -->\([0-9a-f]\{64\}\)<!-- END SHA linux-arm64 -->.*/\1/p' | head -1)"
  [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die "SHA-256 für linux-arm64 nicht in den Release-Notes gefunden."
  asset="actions-runner-linux-arm64-$version.tar.gz"
  curl -fsSL -o "$tmp/$asset" "https://github.com/actions/runner/releases/download/v$version/$asset"
  echo "$sha  $tmp/$asset" | sha256sum -c --quiet - || die "Prüfsumme stimmt nicht."
  mkdir -p "$RUNNER_DIR"
  tar -xzf "$tmp/$asset" -C "$RUNNER_DIR"
  rm -rf "$tmp"
  chown -R "$RUNNER_USER:$RUNNER_USER" "$RUNNER_DIR"
  log "Runner $version installiert (SHA-256 geprüft)"
}

install_runner_dependencies() {
  # Every run, so an interrupted first installation is repaired on re-run.
  "$RUNNER_DIR/bin/installdependencies.sh" >/dev/null
}

# ----------------------------------------------- Playwright system libraries
install_playwright_deps() {
  local version="${PLAYWRIGHT_VERSION:-}"
  if [[ -z "$version" && -f "$SCRIPT_DIR/../../package-lock.json" ]]; then
    version="$(jq -r '.packages["node_modules/@playwright/test"].version // empty' "$SCRIPT_DIR/../../package-lock.json")"
  fi
  [[ -n "$version" ]] || version="1.64.1"
  log "Chromium-Systembibliotheken für Playwright $version"
  # Uses the runner's bundled Node, so no system-wide Node installation is needed.
  local node_dir
  node_dir="$(find "$RUNNER_DIR/externals" -maxdepth 1 -type d -name 'node2*' 2>/dev/null | sort -V | tail -1)"
  if [[ -z "$node_dir" ]]; then
    warn "Kein Node im Runner-Paket gefunden; Playwright-Bibliotheken bitte manuell installieren."
    return
  fi
  ( cd "$(mktemp -d)" && PATH="$node_dir/bin:$PATH" npx --yes "playwright@$version" install-deps chromium >/dev/null ) \
    || warn "playwright install-deps fehlgeschlagen. Ggf. Distribution nicht offiziell unterstützt; Fehlende Bibliotheken zeigt der erste CI-Lauf."
}

# ------------------------------------------------------- register + service
register_runner() {
  local uid; uid="$(id -u "$RUNNER_USER")"
  install -o "$RUNNER_USER" -g "$RUNNER_USER" -m 0755 "$SCRIPT_DIR/runner-job-cleanup.sh" "$HOME_DIR/runner-job-cleanup.sh"

  if [[ ! -f "$RUNNER_DIR/.runner" ]]; then
    local token="${RUNNER_TOKEN:-}"
    if [[ -z "$token" ]]; then
      echo "Registrierungstoken aus GitHub → Repo → Settings → Actions → Runners → New self-hosted runner"
      read -rsp "Token (Eingabe unsichtbar): " token; echo
    fi
    [[ -n "$token" ]] || die "Kein Token angegeben."
    log "Runner registrieren ($RUNNER_NAME, Labels self-hosted,Linux,ARM64,$RUNNER_LABELS)"
    # config.sh checks ./bin/*.so relative to the working directory.
    # shellcheck disable=SC2016  # $1/$@ expand in the inner shell
    as_runner bash -c 'cd "$1" && shift && exec ./config.sh "$@"' _ "$RUNNER_DIR" \
      --unattended --url "$REPO_URL" --token "$token" \
      --name "$RUNNER_NAME" --labels "$RUNNER_LABELS" --work _work --replace >/dev/null
    unset token RUNNER_TOKEN
  else
    log "Runner bereits registriert ($(jq -r '.agentName' "$RUNNER_DIR/.runner" 2>/dev/null || echo '?'))"
  fi

  # Job environment: rootless daemon + cleanup hook. Keep existing lines.
  local env_file="$RUNNER_DIR/.env"
  touch "$env_file"
  sed -i '/^DOCKER_HOST=/d;/^ACTIONS_RUNNER_HOOK_JOB_COMPLETED=/d;/^ACTIONS_RUNNER_HOOK_JOB_STARTED=/d' "$env_file"
  {
    echo "DOCKER_HOST=unix:///run/user/$uid/docker.sock"
    echo "ACTIONS_RUNNER_HOOK_JOB_STARTED=$HOME_DIR/runner-job-cleanup.sh"
    echo "ACTIONS_RUNNER_HOOK_JOB_COMPLETED=$HOME_DIR/runner-job-cleanup.sh"
  } >> "$env_file"
  chown "$RUNNER_USER:$RUNNER_USER" "$env_file"

  log "systemd-User-Dienst github-runner.service"
  install -d -o "$RUNNER_USER" -g "$RUNNER_USER" "$HOME_DIR/.config/systemd/user"
  cat > "$HOME_DIR/.config/systemd/user/github-runner.service" <<'EOF'
[Unit]
Description=GitHub Actions runner for Dream Stream (ADR-26)
Wants=docker.service
After=docker.service network-online.target

[Service]
WorkingDirectory=%h/runner
Environment=DOCKER_HOST=unix://%t/docker.sock
# run.sh forwards SIGTERM to Runner.Listener only with this set; otherwise a
# stop would orphan the listener and a running job (KillMode=process).
Environment=RUNNER_MANUALLY_TRAP_SIG=1
ExecStart=%h/runner/run.sh
Restart=always
RestartSec=10
KillMode=process
KillSignal=SIGTERM
TimeoutStopSec=5min
Nice=10

[Install]
WantedBy=default.target
EOF
  chown "$RUNNER_USER:$RUNNER_USER" "$HOME_DIR/.config/systemd/user/github-runner.service"
  as_runner systemctl --user daemon-reload
  as_runner systemctl --user enable --now github-runner.service
  sleep 5
  as_runner systemctl --user is-active --quiet github-runner.service || die "github-runner.service läuft nicht (journalctl --user -u github-runner als $RUNNER_USER prüfen)."
}

summary() {
  local uid; uid="$(id -u "$RUNNER_USER")"
  cat <<EOF

Fertig. Prüfen:
  sudo -u $RUNNER_USER XDG_RUNTIME_DIR=/run/user/$uid systemctl --user status github-runner docker
  systemctl status user-$uid.slice        # CI-Limits ($CI_CPU_QUOTA CPU, max $CI_MEMORY_MAX RAM)
GitHub: Repo → Settings → Actions → Runners → "$RUNNER_NAME" sollte "Idle" zeigen.

Aktivieren (erst danach nutzt CI den Pi):
  gh variable set DSL_RUNNER -R Schnielz/dream-stream-list --body '["self-hosted","Linux","ARM64","$RUNNER_LABELS"]'
Zurück zu GitHub-gehosteten Runnern:
  gh variable delete DSL_RUNNER -R Schnielz/dream-stream-list
EOF
}

preflight
if $CHECK_ONLY; then exit 0; fi
install_packages
create_user
configure_limits
setup_rootless_docker
install_runner_binary
install_runner_dependencies
install_playwright_deps
register_runner
summary
