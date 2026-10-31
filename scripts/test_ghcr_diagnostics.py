import contextlib
import http.client
import io
import os
from pathlib import Path
import re
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / '.github/workflows/ghcr-diagnostics.yaml'


def program():
    text = WORKFLOW.read_text()
    match = re.search(r"          python3 -I - <<'PY'\n(.*?)\n          PY", text, re.S)
    if not match:
        raise AssertionError('missing inline isolated Python program')
    return '\n'.join(line[10:] for line in match.group(1).splitlines())


class Response:
    def __init__(self, status, body):
        self.status, self.body = status, body
    def read(self, size):
        return self.body[:size]


class DiagnosticsTests(unittest.TestCase):
    def test_inline_probe_is_read_only_and_never_prints_response_data(self):
        responses = [(200, b'{"object":{"sha":"' + b'a' * 40 + b'"}}'),
                     (200, b'{"token":"SECRET-BEARER"}'), (200, b'SECRET-BODY'), (404, b'{"errors":[{"code":"MANIFEST_UNKNOWN"}]}'),
                     (200, b'{"token":"SECRET-BEARER"}'), (200, b'SECRET-BODY'), (404, b'{"errors":[{"code":"MANIFEST_UNKNOWN"}]}')]
        calls = []
        class Connection:
            def __init__(self, host, **kw):
                calls.append([host])
            def request(self, method, path, headers):
                calls[-1].extend([method, path, headers])
            def getresponse(self):
                return Response(*responses.pop(0))
            def close(self): pass
        env = {'GITHUB_TOKEN': 'SECRET-INPUT', 'GITHUB_SHA': 'a' * 40,
               'GITHUB_REF': 'refs/heads/main', 'GITHUB_EVENT_NAME': 'workflow_dispatch',
               'GITHUB_REPOSITORY': 'Schnielz/dream-stream-list'}
        output = io.StringIO()
        with patch.dict(os.environ, env, clear=True), patch.object(http.client, 'HTTPSConnection', Connection), contextlib.redirect_stdout(output):
            exec(compile(program(), str(WORKFLOW), 'exec'), {'__name__': '__main__'})
        self.assertEqual(len(calls), 7)
        self.assertEqual({x[0] for x in calls}, {'api.github.com', 'ghcr.io'})
        self.assertTrue(all(x[1] == 'GET' for x in calls))
        self.assertNotIn('SECRET', output.getvalue())
        self.assertIn('200', output.getvalue())
        self.assertIn('404', output.getvalue())

    def test_generic_or_malformed_404_is_not_a_valid_missing_manifest(self):
        for body in (b'SECRET-BODY', b'{}', b'{"errors":[{"code":"DENIED"}]}', b'{"errors":[]}'):
            responses = [(200, b'{"object":{"sha":"' + b'a' * 40 + b'"}}'),
                         (200, b'{"token":"SECRET-BEARER"}'), (200, b''), (404, body)]
            calls = []
            class Connection:
                def __init__(self, host, **kw): calls.append(host)
                def request(self, method, path, headers): pass
                def getresponse(self): return Response(*responses.pop(0))
                def close(self): pass
            env = {'GITHUB_TOKEN': 'SECRET-INPUT', 'GITHUB_SHA': 'a' * 40,
                   'GITHUB_REF': 'refs/heads/main', 'GITHUB_EVENT_NAME': 'workflow_dispatch',
                   'GITHUB_REPOSITORY': 'Schnielz/dream-stream-list'}
            output = io.StringIO()
            with self.subTest(body=body), patch.dict(os.environ, env, clear=True), patch.object(http.client, 'HTTPSConnection', Connection), contextlib.redirect_stdout(output):
                with self.assertRaises(SystemExit):
                    exec(compile(program(), str(WORKFLOW), 'exec'), {'__name__': '__main__'})
                self.assertNotIn('SECRET', output.getvalue())
                self.assertEqual(len(calls), 4)

    def test_unexpected_missing_status_fails_closed(self):
        responses = [(200, b'{"object":{"sha":"' + b'a' * 40 + b'"}}'),
                     (200, b'{"token":"SECRET-BEARER"}'), (200, b''), (401, b'SECRET-BODY')]
        hosts = []
        class Connection:
            def __init__(self, host, **kw): hosts.append(host)
            def request(self, method, path, headers): pass
            def getresponse(self): return Response(*responses.pop(0))
            def close(self): pass
        env = {'GITHUB_TOKEN': 'SECRET-INPUT', 'GITHUB_SHA': 'a' * 40,
               'GITHUB_REF': 'refs/heads/main', 'GITHUB_EVENT_NAME': 'workflow_dispatch',
               'GITHUB_REPOSITORY': 'Schnielz/dream-stream-list'}
        output = io.StringIO()
        with patch.dict(os.environ, env, clear=True), patch.object(http.client, 'HTTPSConnection', Connection), contextlib.redirect_stdout(output):
            with self.assertRaises(SystemExit) as error:
                exec(compile(program(), str(WORKFLOW), 'exec'), {'__name__': '__main__'})
        self.assertEqual(error.exception.code, 1)
        self.assertEqual(len(hosts), 4)
        self.assertNotIn('SECRET', output.getvalue())

    def test_context_and_main_mismatch_stop_before_ghcr(self):
        for ref, remote_sha, expected_calls in [('refs/heads/evil', 'a' * 40, 0), ('refs/heads/main', 'b' * 40, 1)]:
            calls = []
            class Connection:
                def __init__(self, host, **kw): calls.append(host)
                def request(self, method, path, headers): pass
                def getresponse(self): return Response(200, ('{"object":{"sha":"' + remote_sha + '"}}').encode())
                def close(self): pass
            env = {'GITHUB_TOKEN': 'SECRET-INPUT', 'GITHUB_SHA': 'a' * 40,
                   'GITHUB_REF': ref, 'GITHUB_EVENT_NAME': 'workflow_dispatch',
                   'GITHUB_REPOSITORY': 'Schnielz/dream-stream-list'}
            output = io.StringIO()
            with patch.dict(os.environ, env, clear=True), patch.object(http.client, 'HTTPSConnection', Connection), contextlib.redirect_stdout(output):
                with self.assertRaises(SystemExit):
                    exec(compile(program(), str(WORKFLOW), 'exec'), {'__name__': '__main__'})
            self.assertEqual(len(calls), expected_calls)
            self.assertNotIn('SECRET', output.getvalue())

    def test_network_errors_do_not_expose_secret_details(self):
        class Connection:
            def __init__(self, host, **kw): raise RuntimeError('SECRET network failure')
        env = {'GITHUB_TOKEN': 'SECRET-INPUT', 'GITHUB_SHA': 'a' * 40,
               'GITHUB_REF': 'refs/heads/main', 'GITHUB_EVENT_NAME': 'workflow_dispatch',
               'GITHUB_REPOSITORY': 'Schnielz/dream-stream-list'}
        output = io.StringIO()
        with patch.dict(os.environ, env, clear=True), patch.object(http.client, 'HTTPSConnection', Connection), contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            with self.assertRaises(SystemExit):
                exec(compile(program(), str(WORKFLOW), 'exec'), {'__name__': '__main__'})
        self.assertNotIn('SECRET', output.getvalue())

    def test_workflow_has_no_checkout_and_limits_permissions(self):
        text = WORKFLOW.read_text()
        self.assertNotIn('uses:', text)
        self.assertNotIn('pull_request', text)
        self.assertIn('workflow_dispatch:', text)
        self.assertIn('packages: read', text)
        self.assertNotIn('packages: write', text)
        self.assertNotIn('docker login', text)


if __name__ == '__main__':
    unittest.main()
