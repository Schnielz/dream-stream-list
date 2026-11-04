import os
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


class ReleaseGuardTests(unittest.TestCase):
    def test_guard_rejects_missing_credentials_without_network(self):
        env = {**os.environ, 'GITHUB_SHA': 'a' * 40}
        env.pop('GITHUB_TOKEN', None)
        result = subprocess.run(['bash', str(ROOT / 'scripts/guard-release-tags.sh')],
                                env=env, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('refusing publication', result.stdout)

    def test_push_or_dispatch_on_main_and_guard_precedes_publication(self):
        workflow = (ROOT / '.github/workflows/container.yaml').read_text()
        self.assertIn('  workflow_dispatch:\n', workflow)
        self.assertNotIn('BOOTSTRAP_CONFIRMATION', workflow)
        publish = workflow.split('  publish:\n', 1)[1]
        self.assertIn("(github.event_name == 'push' || github.event_name == 'workflow_dispatch')", publish)
        self.assertIn("github.ref == 'refs/heads/main'", publish)
        self.assertIn("github.repository == 'Schnielz/dream-stream-list'", publish)
        self.assertLess(publish.index('guard-release-tags.sh'), publish.index('name: Publish web tags'))
        self.assertLess(publish.index('guard-release-tags.sh'), publish.index('name: Publish API tags'))


if __name__ == '__main__':
    unittest.main()
