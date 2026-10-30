import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SHA = 'a' * 40


class ReleaseGuardTests(unittest.TestCase):
    def run_guard(self, probe):
        with tempfile.TemporaryDirectory() as directory:
            docker = Path(directory) / 'docker'
            docker.write_text('#!/bin/sh\ncase "$PROBE" in exists) exit 0;; missing) echo manifest unknown >&2;; *) echo denied >&2;; esac\nexit 1\n')
            docker.chmod(0o755)
            env = {**os.environ, 'PATH': directory + ':' + os.environ['PATH'],
                   'GITHUB_SHA': SHA, 'GITHUB_EVENT_NAME': 'workflow_dispatch',
                   'GITHUB_ACTOR': 'Schnielz', 'GITHUB_RUN_ATTEMPT': '1',
                   'REVIEWED_SHA': SHA, 'BOOTSTRAP_CONFIRMATION': 'ABSENT dream-stream-list dream-stream-list-api',
                   'GITHUB_REPOSITORY': 'Schnielz/dream-stream-list', 'GITHUB_RUN_ID': '123', 'PROBE': probe}
            return subprocess.run(['bash', str(ROOT / 'scripts/guard-release-tags.sh')], env=env, capture_output=True, text=True)

    def test_guard_refuses_existing_missing_and_ambiguous_responses(self):
        for probe in ('exists', 'missing', 'error'):
            with self.subTest(probe=probe):
                self.assertNotEqual(self.run_guard(probe).returncode, 0)

    def test_workflow_has_no_dispatch_and_push_publication_fails_explicitly(self):
        workflow = (ROOT / '.github/workflows/container.yaml').read_text()
        self.assertNotIn('workflow_dispatch', workflow)
        self.assertNotIn('BOOTSTRAP_CONFIRMATION', workflow)
        publish = workflow.split('  publish:\n', 1)[1]
        self.assertIn("github.event_name == 'push'", publish)
        blocker = publish.index('name: Publication disabled')
        self.assertIn('exit 1', publish[blocker:publish.index('      - ', blocker)])
        self.assertLess(blocker, publish.index('name: Publish web tags'))
        self.assertIn('guard-release-tags.sh', publish)


if __name__ == '__main__':
    unittest.main()
