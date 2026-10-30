import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SHA = 'a' * 40


class BootstrapGuardTests(unittest.TestCase):
    def run_guard(self, event='workflow_dispatch', actor='Schnielz', reviewed=SHA,
                  confirmation='ABSENT dream-stream-list dream-stream-list-api', attempt='1',
                  probe='error', history=''):
        with tempfile.TemporaryDirectory(dir=ROOT) as directory:
            gh = Path(directory) / 'gh'
            gh.write_text('#!/bin/sh\nprintf "%s" "$HISTORY"\n')
            gh.chmod(0o755)
            docker = Path(directory) / 'docker'
            docker.write_text('#!/bin/sh\ncase "$PROBE" in exists) exit 0;; missing) echo manifest unknown >&2;; *) echo denied >&2;; esac\nexit 1\n')
            docker.chmod(0o755)
            env = {**os.environ, 'PATH': directory + ':' + os.environ['PATH'],
                   'GITHUB_SHA': SHA, 'GITHUB_EVENT_NAME': event, 'GITHUB_ACTOR': actor,
                   'GITHUB_RUN_ATTEMPT': attempt, 'REVIEWED_SHA': reviewed,
                   'BOOTSTRAP_CONFIRMATION': confirmation, 'PROBE': probe, 'HISTORY': history,
                   'GITHUB_REPOSITORY': 'Schnielz/dream-stream-list', 'GITHUB_RUN_ID': '123'}
            return subprocess.run(['bash', str(ROOT / 'scripts/guard-release-tags.sh')], env=env, capture_output=True, text=True)

    def test_bootstrap_requires_exact_authorization_and_rejects_existing_tags(self):
        self.assertEqual(self.run_guard().returncode, 0)
        for params in ({'actor': 'other'}, {'reviewed': 'b' * 40}, {'confirmation': ''},
                       {'attempt': '2'}, {'probe': 'exists'}):
            with self.subTest(params=params):
                self.assertNotEqual(self.run_guard(**params).returncode, 0)

    def test_previous_dispatch_blocks_reauthorization_for_same_sha(self):
        self.assertNotEqual(self.run_guard(history='122').returncode, 0)

    def test_push_is_denied_even_when_tags_are_missing(self):
        for probe in ('missing', 'error', 'exists'):
            with self.subTest(probe=probe):
                self.assertNotEqual(self.run_guard(event='push', probe=probe).returncode, 0)

    def test_publish_job_only_accepts_manual_dispatch(self):
        workflow = (ROOT / '.github/workflows/container.yaml').read_text()
        publish = workflow.split('  publish:\n', 1)[1]
        condition = next(line for line in publish.splitlines() if line.strip().startswith('if:'))
        self.assertIn("github.event_name == 'workflow_dispatch'", condition)
        self.assertNotIn("github.event_name == 'push'", condition)


if __name__ == '__main__':
    unittest.main()
