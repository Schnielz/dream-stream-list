import importlib.util
from pathlib import Path
import tempfile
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

    def test_workflow_publish_guards_and_mutation_scope(self):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        self.assertIn("github.event_name == 'push' && github.ref == 'refs/heads/main' && github.ref_protected", workflow)
        self.assertIn("WEB_IMAGE_DIGEST: ${{ steps.publish_web.outputs.digest }}", workflow)
        self.assertIn("API_IMAGE_DIGEST: ${{ steps.publish_api.outputs.digest }}", workflow)
        self.assertLess(workflow.index("id: publish_api"), workflow.index("name: Update deployment branch"))
        self.assertIn('[[ "$CHANGED_FILES" == "ops/compose.production.yaml" ]]', workflow)
        self.assertIn("git worktree add --detach", workflow)
        self.assertEqual(workflow.count("contents: write"), 1)
        self.assertEqual(workflow.count("packages: write"), 1)
        self.assertNotIn("always()", workflow)


if __name__ == "__main__":
    unittest.main()
