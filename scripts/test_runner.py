"""Static guards for the optional self-hosted Pi runner (ADR-26)."""
from pathlib import Path
import re
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github/workflows/container.yaml"
INSTALL = ROOT / "ops/runner/install-pi-runner.sh"
CLEANUP = ROOT / "ops/runner/runner-job-cleanup.sh"
RUNS_ON = (
    "runs-on: ${{ fromJSON((github.event_name != 'pull_request' || "
    "github.event.pull_request.head.repo.full_name == github.repository) "
    "&& vars.DSL_RUNNER || '\"ubuntu-24.04\"') }}"
)


def job(workflow: str, name: str) -> str:
    body = workflow.split(f"\n  {name}:\n", 1)[1]
    return re.split(r"\n  [a-z0-9-]+:\n", body, maxsplit=1)[0]


class WorkflowRunnerSelectionTests(unittest.TestCase):
    def setUp(self):
        self.workflow = WORKFLOW.read_text()

    def test_every_job_defaults_to_hosted_and_excludes_forks(self):
        for name in ("validate", "build-arm64", "publish"):
            body = job(self.workflow, name)
            self.assertIn(RUNS_ON, body, name)
            self.assertIn("timeout-minutes: 60", body, name)
        self.assertNotIn("runs-on: self-hosted", self.workflow)
        self.assertEqual(self.workflow.count("runs-on:"), 3)

    def test_qemu_only_on_non_arm64_runners(self):
        steps = [s for s in self.workflow.split("\n      - ") if "docker/setup-qemu-action@" in s]
        self.assertEqual(len(steps), 2)
        for step in steps:
            self.assertIn("runner.arch != 'ARM64'", step)

    def test_playwright_system_install_only_on_hosted_runners(self):
        validate = job(self.workflow, "validate")
        self.assertEqual(validate.count("npx playwright install --with-deps chromium"), 1)
        hosted = validate.split('if [ "$RUNNER_ENVIRONMENT" = github-hosted ]; then', 1)[1]
        self.assertTrue(hosted.lstrip().startswith("npx playwright install --with-deps chromium"))

    def test_browser_temp_dir_is_short_on_every_runner(self):
        validate = job(self.workflow, "validate")
        step = 'run: echo "TMPDIR=$RUNNER_TEMP" >> "$GITHUB_ENV"'
        self.assertIn(step, validate)
        self.assertLess(validate.index(step), validate.index("npx playwright install"))
        # The runner context is not available at job level (workflow file error).
        self.assertNotIn("${{ runner.", self.workflow.split("\n    steps:\n", 1)[0])

    def test_trusted_diagnostics_stay_github_hosted(self):
        for name in ("ghcr-diagnostics.yaml", "ghcr-guard-shadow.yaml"):
            text = (ROOT / ".github/workflows" / name).read_text()
            self.assertIn("runs-on: ubuntu-24.04", text, name)
            self.assertNotIn("DSL_RUNNER", text, name)


class InstallScriptTests(unittest.TestCase):
    def setUp(self):
        self.install = INSTALL.read_text()
        self.cleanup = CLEANUP.read_text()

    def test_scripts_parse(self):
        for path in (INSTALL, CLEANUP):
            subprocess.run(["bash", "-n", str(path)], check=True)

    @unittest.skipUnless(shutil.which("shellcheck"), "shellcheck not installed")
    def test_shellcheck(self):
        subprocess.run(["shellcheck", "-S", "warning", str(INSTALL), str(CLEANUP)], check=True)

    def test_runner_never_gets_production_docker_socket(self):
        self.assertNotRegex(self.install, r"usermod[^\n]*-a?G[^\n]*docker")
        self.assertNotRegex(self.install, r"(?m)^[^#\n]*/var/run/docker\.sock")
        self.assertIn("dockerd-rootless-setuptool.sh install", self.install)
        self.assertIn("DOCKER_HOST=unix:///run/user/$uid/docker.sock", self.install)
        self.assertIn("gpasswd -d $RUNNER_USER docker", self.install)

    def test_config_runs_from_runner_directory(self):
        # config.sh checks ./bin/*.so relative to the working directory.
        self.assertIn('cd "$1" && shift && exec ./config.sh "$@"\' _ "$RUNNER_DIR"', self.install)
        self.assertNotIn('"$RUNNER_DIR/config.sh"', self.install)

    def test_runner_download_is_checksum_verified(self):
        self.assertIn("BEGIN SHA linux-arm64", self.install)
        self.assertIn("sha256sum -c", self.install)

    def test_token_is_not_persisted(self):
        self.assertIn('read -rsp', self.install)
        self.assertNotRegex(self.install, r"\$token[^\n]*>>")
        self.assertIn("unset token RUNNER_TOKEN", self.install)

    def test_ci_slice_is_capped(self):
        for key in ("CPUQuota=", "MemoryMax=", "MemoryHigh=", "MemorySwapMax=", "Delegate=cpu cpuset io memory pids"):
            self.assertIn(key, self.install)

    def test_service_stop_reaches_listener_and_rerun_keeps_jobs(self):
        unit = self.install.split("github-runner.service\" <<'EOF'", 1)[1].split("\nEOF", 1)[0]
        self.assertIn("Environment=RUNNER_MANUALLY_TRAP_SIG=1", unit)
        self.assertIn("KillSignal=SIGTERM", unit)
        restart = self.install.index('systemctl restart "user@$uid.service"')
        self.assertIn("if $restart_user_manager; then", self.install[restart - 80:restart])

    def test_cleanup_hook_never_fails_and_logs_out(self):
        self.assertTrue(self.cleanup.rstrip().endswith("exit 0"))
        self.assertNotIn("set -e", self.cleanup)
        self.assertIn("docker logout ghcr.io", self.cleanup)
        buildx = [l for l in self.cleanup.splitlines() if "buildx_buildkit_" in l]
        self.assertEqual(len(buildx), 2)
        self.assertFalse(any("status=" in l for l in buildx))


if __name__ == "__main__":
    unittest.main()
