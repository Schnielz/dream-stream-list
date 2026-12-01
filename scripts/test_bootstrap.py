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

    def test_guard_only_serves_the_read_only_shadow_diagnostic(self):
        # ADR-35: <branch>-<sha> tags are pushed and verified by
        # homeserver-release.sh; the sha- tag guard no longer gates publication.
        container = (ROOT / '.github/workflows/container.yaml').read_text()
        shadow = (ROOT / '.github/workflows/ghcr-guard-shadow.yaml').read_text()
        self.assertNotIn('guard-release-tags', container)
        self.assertIn('guard-release-tags.py', shadow)

if __name__ == '__main__':
    unittest.main()
