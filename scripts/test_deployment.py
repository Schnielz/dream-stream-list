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
            line = next(line for line in self.source.splitlines() if image + "@" in line and "image: " in line)
            for invalid in (self.source.replace(line, ""), self.source + "\n" + line,
                            self.source.replace(image + "@", image.replace("ghcr.io", "ghcrXio") + "@"),
                            self.source.replace(line, "    image: " + image + ":stable"),
                            self.source.replace(image + "@", "&bad anchor " + image + "@")):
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

    def test_deployed_manifest_drift_fails_without_overwriting_hardening(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "compose.yaml"
            hardened = updater.replace_image_digests(self.source, WEB, API) + "\n# administrator hardening\n"
            destination.write_text(hardened)
            with self.assertRaises(ValueError):
                updater.update_deployed_file(ROOT / "ops/compose.production.yaml", destination, WEB, API)
            self.assertEqual(destination.read_text(), hardened)

    def test_deployed_manifest_matching_template_updates_only_digests(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "compose.yaml"
            old = updater.replace_image_digests(self.source, WEB, API)
            destination.write_text(old)
            new_web, new_api = "sha256:" + "c" * 64, "sha256:" + "d" * 64
            updater.update_deployed_file(ROOT / "ops/compose.production.yaml", destination, new_web, new_api)
            self.assertEqual(destination.read_text(), old.replace(WEB, new_web).replace(API, new_api))

    def test_deployed_manifest_symlinks_are_rejected_without_modifying_targets(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            deployed = updater.replace_image_digests(self.source, WEB, API)
            for ancestor_link in (False, True):
                with self.subTest(ancestor_link=ancestor_link):
                    case = root / str(ancestor_link)
                    case.mkdir()
                    outside = case / "outside"
                    outside.mkdir()
                    target = outside / "compose.production.yaml"
                    target.write_text(deployed)
                    ops = case / "ops"
                    if ancestor_link:
                        ops.symlink_to(outside, target_is_directory=True)
                    else:
                        ops.mkdir()
                        (ops / target.name).symlink_to(target)
                    destination = ops / target.name
                    for digests in ((WEB, API), ("sha256:" + "c" * 64, API)):
                        with self.assertRaises((ValueError, OSError)):
                            updater.update_deployed_file(ROOT / "ops/compose.production.yaml", destination, *digests)
                        self.assertEqual(target.read_text(), deployed)
                        self.assertEqual(sorted(p.name for p in outside.iterdir()), [target.name])

    def test_each_image_push_immediately_follows_main_recheck(self):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        for name in ("Publish web tags", "Publish API tags"):
            preceding = workflow.split("      - name: " + name, 1)[0]
            last_step = preceding.rsplit("      - name:", 1)[-1]
            self.assertIn('bash "$GITHUB_WORKSPACE/scripts/release-preflight.sh"', last_step)
        self.assertIn('scripts/update-deployment-compose.py --deployed', workflow)

    def test_workflow_checks_deployment_git_mode_before_update(self):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        update_step = workflow.split("      - name: Update deployment branch", 1)[1]
        self.assertIn('git -C "$DEPLOY_WORKTREE" ls-files --stage -- ops/compose.production.yaml', update_step)
        self.assertLess(update_step.index('ls-files --stage'), update_step.index('scripts/update-deployment-compose.py --deployed'))
        self.assertIn('100644', update_step.split('scripts/update-deployment-compose.py --deployed', 1)[0])

    def test_missing_deployed_manifest_never_creates_one(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "missing.yaml"
            with self.assertRaises(OSError):
                updater.update_deployed_file(ROOT / "ops/compose.production.yaml", destination, WEB, API)
            self.assertFalse(destination.exists())

    def test_deployed_placeholder_fails_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "compose.yaml"
            destination.write_text(self.source)
            with self.assertRaises(ValueError):
                updater.update_deployed_file(ROOT / "ops/compose.production.yaml", destination, WEB, API)
            self.assertEqual(destination.read_text(), self.source)

    def test_only_web_has_a_publishable_edge_network(self):
        # An internal-only endpoint does not exercise the intended host-port path.
        web, api = self.source.split('\n  api:\n', 1)
        api, networks = api.split('\nnetworks:\n', 1)
        api, preview = api.split('\n  preview:\n', 1)
        self.assertIn('networks: [application, edge]', web)
        self.assertIn('networks: [application]', api)
        self.assertNotIn('ports:', api)
        self.assertIn('  application:\n    internal: true', networks)
        self.assertIn('  edge:', networks)
        edge = networks.split('  edge:', 1)[1].split('\nvolumes:', 1)[0]
        self.assertNotIn('internal: true', edge)

    def test_only_preview_has_internet_egress_and_no_data(self):
        # ADR-25: the API stays internal; only the stateless preview service
        # joins the egress bridge, without ports, volumes or secrets.
        body = self.source.split('\n  preview:\n', 1)[1].split('\nnetworks:\n', 1)[0]
        networks = self.source.split('\nnetworks:\n', 1)[1]
        self.assertIn('networks: [application, egress]', body)
        for forbidden in ('ports:', 'volumes:', 'DATABASE', 'ORIGIN', 'edge'):
            self.assertNotIn(forbidden, body)
        self.assertIn('image: *api-image', body)
        self.assertIn('read_only: true', body)
        self.assertIn('cap_drop: [ALL]', body)
        egress = networks.split('  egress:', 1)[1].split('\nvolumes:', 1)[0]
        self.assertNotIn('internal: true', egress)
        self.assertEqual(self.source.count('egress'), 3)
        self.assertIn('DREAM_STREAM_LINK_PREVIEW_ORIGIN: http://preview:3001', self.source)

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
        self.assertIn("  workflow_dispatch:\n", workflow)
        self.assertIn("if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch')", workflow)
        self.assertIn("bash \"$GITHUB_WORKSPACE/scripts/guard-release-tags.sh\"", workflow)
        self.assertNotIn("github.ref_protected", workflow)
        self.assertIn("github.repository == 'Schnielz/dream-stream-list'", workflow)
        self.assertIn("github.ref == 'refs/heads/main'", workflow)
        self.assertNotIn("reviewedMainSHA", workflow)
        self.assertIn("needs: [validate, build-arm64]", workflow)
        self.assertLess(workflow.index("name: Release preflight"), workflow.index("uses: docker/login-action@"))
        self.assertEqual(workflow.count('bash "$GITHUB_WORKSPACE/scripts/release-preflight.sh"'), 4)
        self.assertIn('bash "$GITHUB_WORKSPACE/scripts/release-preflight.sh"\n          gh api --method PATCH', workflow)
        self.assertIn("WEB_IMAGE_DIGEST: ${{ steps.publish_web.outputs.digest }}", workflow)
        self.assertIn("API_IMAGE_DIGEST: ${{ steps.publish_api.outputs.digest }}", workflow)
        self.assertLess(workflow.index("id: publish_api"), workflow.index("name: Update deployment branch"))
        self.assertIn('[[ "$CHANGED_FILES" == "ops/compose.production.yaml" ]]', workflow)
        self.assertIn("git worktree add --detach", workflow)
        self.assertEqual(workflow.count("contents: write"), 1)
        self.assertEqual(workflow.count("packages: write"), 1)
        self.assertNotIn("always()", workflow)

    def test_deploy_worktree_survives_stale_registration_from_reused_checkout(self):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        start = workflow.index("          git worktree prune\n")
        end = workflow.index("' EXIT\n", start) + len("' EXIT\n")
        snippet = "\n".join(line[10:] for line in workflow[start:end].splitlines())
        self.assertLess(start, workflow.index("git worktree add --detach"))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            checkout = root / "checkout"
            temp = root / "runner-temp"
            def git(*args, cwd=checkout):
                return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True)
            git("init", "-b", "main", str(checkout), cwd=root)
            git("config", "user.name", "Test")
            git("config", "user.email", "test@example.invalid")
            git("commit", "--allow-empty", "-m", "initial")
            git("update-ref", "refs/remotes/origin/deploy", "HEAD")
            temp.mkdir()
            worktree = temp / "dream-stream-deploy"
            # Previous run on the self-hosted runner: RUNNER_TEMP is wiped afterwards.
            git("worktree", "add", "--detach", str(worktree), "origin/deploy")
            subprocess.run(["rm", "-rf", str(worktree)], check=True)
            env = {**os.environ, "DEPLOY_WORKTREE": str(worktree), "GITHUB_WORKSPACE": str(checkout)}
            script = "set -euo pipefail\n" + snippet + "\ntest -d \"$DEPLOY_WORKTREE\"\nexit 3\n"
            result = subprocess.run(["bash", "-c", script], cwd=checkout, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 3, result.stderr)
            self.assertFalse(worktree.exists())
            self.assertNotIn(str(worktree), git("worktree", "list").stdout)

    def _run_deploy_readback(self, responses):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        patch_line = '          gh api --method PATCH "repos/$GITHUB_REPOSITORY/git/refs/heads/deploy"'
        start = workflow.index("\n", workflow.index(patch_line)) + 1
        end = workflow.index("\n      - ", start) if "\n      - " in workflow[start:] else len(workflow)
        snippet = "\n".join(line[10:] for line in workflow[start:end].splitlines())
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "responses").write_text("\n".join(responses) + "\n")
            (root / "gh").write_text(
                "#!/usr/bin/env bash\n"
                'echo call >> "$STUB_DIR/calls"\n'
                'line="$(head -n1 "$STUB_DIR/responses")"\n'
                'if [[ "$(wc -l < "$STUB_DIR/responses")" -gt 1 ]]; then sed -i 1d "$STUB_DIR/responses"; fi\n'
                'echo "$line"\n'
            )
            (root / "sleep").write_text('#!/usr/bin/env bash\necho "$1" >> "$STUB_DIR/sleeps"\n')
            for name in ("gh", "sleep"):
                (root / name).chmod(0o755)
            env = {
                **os.environ,
                "PATH": f"{root}:{os.environ['PATH']}",
                "STUB_DIR": str(root),
                "GITHUB_REPOSITORY": "owner/repo",
                "commit": "c" * 40,
            }
            script = "set -euo pipefail\n" + snippet + "\nexit 3\n"
            result = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True)
            calls = (root / "calls").read_text().count("call") if (root / "calls").exists() else 0
            sleeps = (root / "sleeps").read_text().split() if (root / "sleeps").exists() else []
            return result, calls, sleeps

    def test_deploy_ref_readback_tolerates_delayed_api_consistency(self):
        result, calls, sleeps = self._run_deploy_readback(["a" * 40, "a" * 40, "c" * 40])
        self.assertEqual(result.returncode, 3, result.stderr)
        self.assertEqual(calls, 3)
        self.assertEqual(sleeps, ["2", "2"])

    def test_deploy_ref_readback_still_fails_closed_after_bounded_retries(self):
        result, calls, sleeps = self._run_deploy_readback(["a" * 40])
        self.assertEqual(result.returncode, 1)
        self.assertIn("Deploy ref read-back differs.", result.stderr)
        self.assertEqual(calls, 5)
        self.assertEqual(sleeps, ["2"] * 4)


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
