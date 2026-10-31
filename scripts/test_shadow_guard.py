import contextlib
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / '.github/workflows/ghcr-guard-shadow.yaml'
GUARD = (ROOT / 'scripts/guard-release-tags.py').read_bytes()
SHA = 'f' * 40
ANCHOR = 'dcdf1340f9b9533a11867b3e95f01944089f9ef8'

class ShadowTests(unittest.TestCase):
    def execute(self, tamper=False, wrong_main=False, existing_status=200, misleading=False, auth_status=200):
        text = WORKFLOW.read_text()
        source = text.split("          python3 -I - <<'PY'\n", 1)[1].split('\n          PY', 1)[0]
        source = '\n'.join(line[10:] for line in source.splitlines())
        calls = []
        class Response:
            def __init__(self, status, body): self.status, self.body = status, body
            def read(self, size): return self.body[:size]
        class Connection:
            def __init__(self, host, **kwargs): self.host = host
            def request(self, method, path, headers): self.method, self.path = method, path; calls.append((self.host, method, path))
            def getresponse(self):
                if self.host == 'api.github.com':
                    if self.path.endswith('/git/ref/heads/main'):
                        return Response(200, json.dumps({'object': {'sha': '0' * 40 if wrong_main else SHA}}).encode())
                    return Response(200, GUARD + (b'\n' if tamper else b''))
                if self.path.startswith('/token?'): return Response(auth_status, b'{"token":"SECRET-BEARER"}')
                if self.path.endswith('sha-' + ANCHOR):
                    class MisleadingStatus(int):
                        def __ne__(self, other): raise ValueError('unrelated exception')
                    # The first anchor is the control; the second is the candidate.
                    count = sum(p == self.path for _, _, p in calls)
                    status = MisleadingStatus(200) if misleading and count == 4 else existing_status
                    return Response(status, b'')
                return Response(404, b'{"errors":[{"code":"MANIFEST_UNKNOWN"}]}')
            def close(self): pass
        output = io.StringIO()
        env = {'GITHUB_TOKEN':'SECRET-INPUT', 'GITHUB_SHA':SHA, 'GITHUB_REF':'refs/heads/main', 'GITHUB_REPOSITORY':'Schnielz/dream-stream-list', 'GITHUB_EVENT_NAME':'workflow_dispatch'}
        with patch.dict(os.environ, env, clear=True), patch.object(http.client, 'HTTPSConnection', Connection), contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            try: exec(compile(source, '<shadow>', 'exec'), {'__name__':'__main__'}); status = 0
            except SystemExit as e: status = e.code
        self.assertNotIn('SECRET', output.getvalue())
        return status, calls

    def test_workflow_runs_exact_guard_for_random_and_existing(self):
        status, calls = self.execute()
        self.assertEqual(status, 0)
        self.assertTrue(all(method == 'GET' for _, method, _ in calls))
        manifests = [p for h, _, p in calls if '/manifests/' in p]
        self.assertEqual(len(manifests), 10)
        for name in ('dream-stream-list', 'dream-stream-list-api'):
            prefix = '/v2/schnielz/' + name + '/manifests/sha-' + ANCHOR
            self.assertGreaterEqual(manifests.count(prefix), 3)

    def test_bad_hash_or_main_never_reaches_registry(self):
        for kwargs in ({'tamper': True}, {'wrong_main': True}):
            with self.subTest(kwargs=kwargs):
                status, calls = self.execute(**kwargs)
                self.assertNotEqual(status, 0)
                self.assertFalse(any(h == 'ghcr.io' for h, _, _ in calls))

    def test_existing_anchor_failure_is_not_a_successful_rejection(self):
        self.assertNotEqual(self.execute(existing_status=404)[0], 0)

    def test_misleading_exception_is_not_accepted(self):
        self.assertNotEqual(self.execute(misleading=True)[0], 0)

    def test_auth_failure_is_inconclusive(self):
        self.assertNotEqual(self.execute(auth_status=401)[0], 0)

    def test_publication_stays_disabled_and_shadow_is_read_only(self):
        text = WORKFLOW.read_text()
        self.assertNotIn('checkout', text.lower())
        self.assertIn('packages: write', text)
        self.assertIn('contents: write', text)
        self.assertIn('actions: read', text)
        self.assertIn('name: Publication disabled', (ROOT / '.github/workflows/container.yaml').read_text())
        self.assertIn(hashlib.sha256(GUARD).hexdigest(), text)

if __name__ == '__main__': unittest.main()
