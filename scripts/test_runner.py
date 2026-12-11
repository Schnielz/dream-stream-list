"""Static guards for the CI runner split (ADR-35).

validate and the amd64 build run GitHub-hosted; only publish/deploy runs on
the self-hosted homeserver runner, never for pull requests. The retired Pi
runner scripts (ADR-26) keep their own guards below until they are removed.
"""
from pathlib import Path
import re
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / ".github/workflows"
WORKFLOW = WORKFLOWS / "container.yaml"
INSTALL = ROOT / "ops/runner/install-pi-runner.sh"
CLEANUP = ROOT / "ops/runner/runner-job-cleanup.sh"
HOSTED = "runs-on: ubuntu-24.04"
SELF_HOSTED = "runs-on: [self-hosted, Linux, X64, homeserver]"


def job(workflow: str, name: str) -> str:
    body = workflow.split(f"\n  {name}:\n", 1)[1]
    return re.split(r"\n  [a-z0-9-]+:\n", body, maxsplit=1)[0]


class WorkflowRunnerSelectionTests(unittest.TestCase):
    def setUp(self):
        self.workflow = WORKFLOW.read_text()

    def test_validate_and_build_are_github_hosted(self):
        for name in ("validate", "real-e2e", "build-amd64"):
            body = job(self.workflow, name)
            self.assertIn(HOSTED, body, name)
            code = "\n".join(l for l in body.splitlines() if not l.strip().startswith("#"))
            self.assertNotIn("self-hosted", code, name)
            self.assertIn("timeout-minutes: 60", body, name)

    def test_build_runs_parallel_and_publish_waits_for_every_gate(self):
        self.assertNotIn("needs:", job(self.workflow, "build-amd64"))
        for name in ("validate", "real-e2e"):
            self.assertIn("    needs: reuse\n", job(self.workflow, name), name)
        self.assertIn("needs: [reuse, validate, real-e2e, build-amd64]", job(self.workflow, "publish"))

    def test_reuse_only_on_develop_push_with_read_only_rights(self):
        # ADR-37: the skip path exists for develop pushes only; main and pull
        # requests always validate. The job may read checks, nothing else.
        reuse = job(self.workflow, "reuse")
        self.assertIn("    if: github.event_name == 'push' && github.ref == 'refs/heads/develop'\n", reuse)
        self.assertIn(HOSTED, reuse)
        permissions = reuse.split("\n    permissions:\n", 1)[1].split("\n    outputs:\n", 1)[0]
        self.assertEqual([l.strip() for l in permissions.splitlines()], ["contents: read", "checks: read"])
        # Same tree as the merged pull-request head, and that head's latest
        # validate and real-e2e check runs all succeeded.
        self.assertIn("git rev-parse --verify -q 'HEAD^2'", reuse)
        self.assertIn('"$(git rev-parse \'HEAD^{tree}\')" = "$(git rev-parse "$head^{tree}")"', reuse)
        self.assertIn("check-runs?filter=latest", reuse)
        self.assertIn('["validate", "real-e2e (diagnostic)", "real-e2e (production)"] - $passed | length', reuse)
        self.assertIn("tested=false\n", reuse)
        self.assertEqual(self.workflow.count("tested=true"), 1)
        # The required names must match the jobs that produce those checks.
        self.assertIn("build: [diagnostic, production]", job(self.workflow, "real-e2e"))
        self.assertIn("name: real-e2e (${{ matrix.build }})", job(self.workflow, "real-e2e"))
        for name in ("validate", "real-e2e"):
            self.assertIn("!cancelled() && needs.reuse.outputs.tested != 'true'", job(self.workflow, name), name)
        self.assertNotIn("reuse", job(self.workflow, "build-amd64"))

    def test_release_pull_request_skips_hosted_jobs(self):
        # #317: develop's push run already validated the release PR's head;
        # main's push run validates again before publish.
        condition = "(github.event_name != 'pull_request' || github.head_ref != 'develop')"
        self.assertIn("if: github.event_name != 'pull_request' || github.head_ref != 'develop'\n",
                      job(self.workflow, "build-amd64"))
        for name in ("validate", "real-e2e"):
            self.assertIn(condition, job(self.workflow, name), name)
        publish = job(self.workflow, "publish")
        self.assertNotIn("head_ref", publish)

    def test_self_hosted_runner_only_for_publish(self):
        publish = job(self.workflow, "publish")
        self.assertIn(SELF_HOSTED, publish)
        self.assertIn("timeout-minutes: 60", publish)
        self.assertEqual(self.workflow.count("runs-on:"), 5)
        self.assertEqual(self.workflow.count(SELF_HOSTED), 1)
        # No runner choice through variables or expressions any more (ADR-26 retired).
        self.assertNotIn("DSL_RUNNER", self.workflow)
        self.assertNotRegex(self.workflow, r"runs-on:[^\n]*\$\{\{")

    def test_self_hosted_runner_never_serves_pull_requests_or_forks(self):
        publish = job(self.workflow, "publish")
        condition = publish.split("\n    if: ", 1)[1].split("\n", 1)[0]
        self.assertIn("(github.event_name == 'push' || github.event_name == 'workflow_dispatch')", condition)
        self.assertIn("github.repository == 'Schnielz/dream-stream-list'", condition)
        self.assertNotIn("pull_request", condition)
        for path in WORKFLOWS.glob("*.y*ml"):
            self.assertNotIn("pull_request_target", path.read_text(), path.name)

    def test_no_host_docker_socket_in_ci(self):
        # The runner's Docker is the rootless daemon of ci-runner; CI itself
        # never mounts or addresses a Docker socket of the production host.
        for path in [*WORKFLOWS.glob("*.y*ml"), ROOT / "scripts/smoke-containers.py",
                     ROOT / "scripts/homeserver-release.sh"]:
            text = path.read_text()
            self.assertNotIn("docker.sock", text, path.name)
            self.assertNotIn("DOCKER_HOST", text, path.name)
            self.assertNotRegex(text, r"(?m)^\s*-\s*-v\b|--privileged", path.name)

    def test_amd64_only_without_emulation(self):
        self.assertNotIn("setup-qemu-action", self.workflow)
        self.assertNotIn("arm64", self.workflow.lower())
        platforms = re.findall(r"platforms: (\S+)", self.workflow)
        self.assertEqual(len(platforms), 4)
        self.assertEqual(set(platforms), {"linux/amd64"})
        smoke = (ROOT / "scripts/smoke-containers.py").read_text()
        self.assertNotIn("arm64", smoke.lower())
        self.assertIn('"--platform", "linux/amd64"', smoke)

    def test_playwright_system_install_on_hosted_validate(self):
        for name in ("validate", "real-e2e"):
            body = job(self.workflow, name)
            self.assertEqual(body.count("npx playwright install --with-deps chromium"), 1, name)
            self.assertNotIn("RUNNER_ENVIRONMENT", body, name)

    def test_browser_temp_dir_is_short_on_every_runner(self):
        step = 'run: echo "TMPDIR=$RUNNER_TEMP" >> "$GITHUB_ENV"'
        for name in ("validate", "real-e2e"):
            body = job(self.workflow, name)
            self.assertIn(step, body, name)
            self.assertLess(body.index(step), body.index("npx playwright install"), name)
        # The runner context is not available at job level (workflow file error).
        self.assertNotIn("${{ runner.", self.workflow.split("\n    steps:\n", 1)[0])

    def test_trusted_diagnostics_stay_github_hosted(self):
        for name in ("ghcr-diagnostics.yaml", "ghcr-guard-shadow.yaml"):
            text = (WORKFLOWS / name).read_text()
            self.assertIn(HOSTED, text, name)
            self.assertNotIn("self-hosted", text, name)


class RetiredPiRunnerScriptTests(unittest.TestCase):
    """ops/runner is retired (ADR-35); guards stay until the files are removed."""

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
