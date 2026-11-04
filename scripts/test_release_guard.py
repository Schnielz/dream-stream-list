import contextlib
import http.client
import io
import os
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts/guard-release-tags.py'
MISSING = b'{"errors":[{"code":"MANIFEST_UNKNOWN"}]}'

class GuardTests(unittest.TestCase):
    def run_guard(self, responses, sha='a' * 40):
        calls = []
        class Response:
            def __init__(self, status, body): self.status, self.body = status, body
            def read(self, size): return self.body[:size]
        class Connection:
            def __init__(self, host, **kwargs): calls.append([host])
            def request(self, method, path, headers): calls[-1].extend((method, path, headers))
            def getresponse(self):
                item = responses.pop(0)
                if isinstance(item, Exception): raise item
                return Response(*item)
            def close(self): pass
        output = io.StringIO()
        env = {'GITHUB_TOKEN': 'SECRET-INPUT', 'GITHUB_SHA': sha}
        with patch.dict(os.environ, env, clear=True), patch.object(http.client, 'HTTPSConnection', Connection), contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            try:
                runpy.run_path(str(SCRIPT), run_name='__main__')
                status = 0
            except SystemExit as e: status = e.code
        self.assertNotIn('SECRET', output.getvalue())
        return status, calls

    def test_both_authenticated_anchors_and_missing_targets_allow(self):
        responses = [(200, b'{"token":"SECRET"}'), (200, b''), (404, MISSING)] * 2
        status, calls = self.run_guard(responses)
        self.assertEqual(status, 0)
        self.assertEqual(len(calls), 6)
        self.assertTrue(all(c[0] == 'ghcr.io' and c[1] == 'GET' for c in calls))
        self.assertTrue(all('sha-dcdf1340f9b9533a11867b3e95f01944089f9ef8' in calls[i][2] for i in (1, 4)))
        self.assertTrue(all('sha-' + 'a' * 40 in calls[i][2] for i in (2, 5)))

    def test_ambiguous_responses_fail_closed(self):
        for index, response in [(0, (401, b'')), (0, (302, b'')), (0, (200, b'{}')),
                                (1, (404, MISSING)), (1, (302, b'')), (1, (200, b'x' * 65537)),
                                (2, (200, b'')), (2, (401, b'')), (2, (404, b'{}')),
                                (2, (404, b'{"errors":[{"code":"DENIED"}]}')),
                                (2, (404, b'{"errors":[{"code":"MANIFEST_UNKNOWN"},{"code":"DENIED"}]}')),
                                (2, RuntimeError('SECRET exception'))]:
            responses = [(200, b'{"token":"SECRET"}'), (200, b''), (404, MISSING)] * 2
            responses[index] = response
            with self.subTest(index=index, response=response):
                self.assertNotEqual(self.run_guard(responses)[0], 0)

    def test_invalid_sha_never_requests(self):
        status, calls = self.run_guard([], sha='a' * 40 + '\n')
        self.assertNotEqual(status, 0)
        self.assertEqual(calls, [])

    def test_workflow_runs_tests_and_guard_before_publish(self):
        text = (ROOT / '.github/workflows/container.yaml').read_text()
        self.assertIn('test_release_guard.py', text)
        self.assertNotIn('name: Publication disabled', text)
        self.assertLess(text.index('name: Refuse existing or unverifiable commit tags'), text.index('name: Publish web tags'))
        self.assertIn('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}', text)

    def test_production_e2e_runs_after_diagnostic_even_on_failure(self):
        text = (ROOT / '.github/workflows/container.yaml').read_text()
        production = text.split('- name: Real E2E production build', 1)[1].split('\n      - ', 1)[0]
        self.assertIn("if: ${{ !cancelled() && (steps.diagnostic_e2e.outcome == 'success' || steps.diagnostic_e2e.outcome == 'failure') }}", production)
        diagnostic = text.split('- run: npm run test:e2e:real', 1)[1].split('\n      - ', 1)[0]
        self.assertIn('id: diagnostic_e2e', diagnostic)
        self.assertNotIn('continue-on-error', diagnostic)

if __name__ == '__main__': unittest.main()
