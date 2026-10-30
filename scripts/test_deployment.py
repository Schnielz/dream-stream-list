import importlib.util
from pathlib import Path
import tempfile
import os
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("updater", ROOT / "scripts/update-deployment-compose.py")
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)
WEB = "sha256:" + "a" * 64
API = "sha256:" + "b" * 64


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.source = (ROOT / "ops/compose.production.yaml").read_text()

    def test_only_expected_tokens_change_and_idempotent(self):
        actual = updater.replace_image_digests(self.source, WEB, API)
        self.assertEqual(actual, self.source.replace("__WEB_IMAGE_DIGEST__", WEB).replace("__API_IMAGE_DIGEST__", API))
        self.assertEqual(updater.replace_image_digests(actual, WEB, API), actual)
        self.assertNotIn("__IMAGE_DIGEST__", actual)

    def test_missing_duplicate_lookalike_and_mutable_tags_fail_closed(self):
        for service, image in updater.IMAGES.items():
            line = next(line for line in self.source.splitlines() if "image: " + image + "@" in line)
            for invalid in (self.source.replace(line, ""), self.source + "\n" + line,
                            self.source.replace(image + "@", image.replace("ghcr.io", "ghcrXio") + "@"),
                            self.source.replace(line, "    image: " + image + ":stable")):
                with self.subTest(service=service, invalid=invalid):
                    with self.assertRaises(ValueError):
                        updater.replace_image_digests(invalid, WEB, API)

    def test_invalid_digests(self):
        for value in (None, "", "sha256:" + "A" * 64, WEB + "\n", "sha256:" + "0" * 63, "latest"):
            for digests in ((value, API), (WEB, value)):
                with self.subTest(digests=digests), self.assertRaises(ValueError):
                    updater.replace_image_digests(self.source, *digests)

    def test_invalid_input_never_overwrites_destination(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "compose.yaml"
            destination.write_text("untouched")
            with self.assertRaises(ValueError):
                updater.update_file(ROOT / "ops/compose.production.yaml", destination, WEB, "invalid")
            self.assertEqual(destination.read_text(), "untouched")

    def test_only_web_has_a_publishable_edge_network(self):
        # An internal-only endpoint does not exercise the intended host-port path.
        web, api = self.source.split('\n  api:\n', 1)
        api, networks = api.split('\nnetworks:\n', 1)
        self.assertIn('networks: [application, edge]', web)
        self.assertIn('networks: [application]', api)
        self.assertNotIn('ports:', api)
        self.assertIn('  application:\n    internal: true', networks)
        self.assertIn('  edge:', networks)
        edge = networks.split('  edge:', 1)[1].split('\nvolumes:', 1)[0]
        self.assertNotIn('internal: true', edge)

    def test_publish_queue_preserves_latest_when_builds_finish_out_of_order(self):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        publish = workflow.split("\n  publish:\n", 1)[1]
        concurrency = publish.split("\n    concurrency:\n", 1)[1].split("\n    steps:\n", 1)[0]
        settings = dict(line.strip().split(": ", 1) for line in concurrency.strip().splitlines())
        self.assertEqual(settings, {"group": "publish-main", "cancel-in-progress": "false", "queue": "max"})

        # A is active, C (latest main) finishes building before older B.
        # Model GitHub's documented pending-queue policies, not a live runner.
        def pending_after_arrivals(policy):
            pending = []
            for run in ("C", "B"):
                if policy == "single":
                    pending.clear()
                elif len(pending) == 100:
                    continue
                pending.append(run)
            return pending

        self.assertEqual(pending_after_arrivals("single"), ["B"])
        pending = pending_after_arrivals(settings["queue"])
        self.assertEqual(pending, ["C", "B"])
        # Preflight accepts only the current main SHA, so B cannot publish later.
        self.assertEqual([run for run in pending if run == "C"], ["C"])

    def test_workflow_publish_guards_and_mutation_scope(self):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        self.assertIn("if: github.event_name == 'workflow_dispatch'", workflow)
        self.assertIn("workflow_dispatch:", workflow)
        self.assertIn("bash \"$GITHUB_WORKSPACE/scripts/guard-release-tags.sh\"", workflow)
        self.assertNotIn("github.ref_protected", workflow)
        self.assertIn("github.repository == 'Schnielz/dream-stream-list'", workflow)
        self.assertIn("github.ref == 'refs/heads/main'", workflow)
        self.assertNotIn("reviewedMainSHA", workflow)
        self.assertIn("needs: [validate, build-arm64]", workflow)
        self.assertLess(workflow.index("name: Release preflight"), workflow.index("uses: docker/login-action@"))
        self.assertEqual(workflow.count('bash "$GITHUB_WORKSPACE/scripts/release-preflight.sh"'), 3)
        self.assertIn('bash "$GITHUB_WORKSPACE/scripts/release-preflight.sh"\n          gh api --method PATCH', workflow)
        self.assertIn("WEB_IMAGE_DIGEST: ${{ steps.publish_web.outputs.digest }}", workflow)
        self.assertIn("API_IMAGE_DIGEST: ${{ steps.publish_api.outputs.digest }}", workflow)
        self.assertLess(workflow.index("id: publish_api"), workflow.index("name: Update deployment branch"))
        self.assertIn('[[ "$CHANGED_FILES" == "ops/compose.production.yaml" ]]', workflow)
        self.assertIn("git worktree add --detach", workflow)
        self.assertEqual(workflow.count("contents: write"), 1)
        self.assertEqual(workflow.count("packages: write"), 1)
        self.assertNotIn("always()", workflow)


class ReleasePreflightTests(unittest.TestCase):
    def test_remote_main_and_existing_deploy_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            remote = root / "remote.git"
            local = root / "local"
            def git(*args, cwd=root):
                return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()
            git("init", "--bare", str(remote))
            git("init", "-b", "main", str(local))
            git("config", "user.name", "Test", cwd=local)
            git("config", "user.email", "test@example.invalid", cwd=local)
            git("commit", "--allow-empty", "-m", "initial", cwd=local)
            sha = git("rev-parse", "HEAD", cwd=local)
            git("remote", "add", "origin", str(remote), cwd=local)
            git("push", "origin", "main", cwd=local)
            def preflight(event_sha=sha):
                return subprocess.run(["bash", str(ROOT / "scripts/release-preflight.sh")], cwd=local,
                    env={**os.environ, "GITHUB_SHA": event_sha}, capture_output=True, text=True)
            self.assertNotEqual(preflight().returncode, 0, "missing deploy")
            git("push", "origin", "main:deploy", cwd=local)
            self.assertEqual(preflight().returncode, 0)
            for invalid in ("abc", "A" * 40, sha + "\n", "0" * 40):
                with self.subTest(invalid=invalid):
                    self.assertNotEqual(preflight(invalid).returncode, 0)
            self.assertNotEqual(preflight("0" * 40).returncode, 0)
            git("commit", "--allow-empty", "-m", "advance", cwd=local)
            git("push", "origin", "main", cwd=local)
            self.assertNotEqual(preflight().returncode, 0, "advanced main")


if __name__ == "__main__":
    unittest.main()
