import contextlib
import http.client
import io
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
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

    def real_e2e_job(self, text):
        return text.split('\n  real-e2e:\n', 1)[1].split('\n  build-amd64:\n', 1)[0]

    def test_both_real_e2e_builds_run_in_parallel_and_independently(self):
        text = (ROOT / '.github/workflows/container.yaml').read_text()
        real = self.real_e2e_job(text)
        self.assertIn('    strategy:\n      fail-fast: false\n      matrix:\n        build: [diagnostic, production]\n', real)
        self.assertIn("COMPOSER_DIAGNOSTIC_DEV_BUILD: ${{ matrix.build == 'diagnostic' && '1' || '0' }}", real)
        self.assertIn('    needs: reuse\n', real)
        # Real E2E builds the app itself (e2e-real/run.sh); validate no longer runs it.
        validate = text.split('\n  validate:\n', 1)[1].split('\n  real-e2e:\n', 1)[0]
        self.assertNotIn('test:e2e:real', validate)
        step = real.split('id: real_e2e\n', 1)[0].rsplit('\n      - ', 1)[-1] + real.split('id: real_e2e\n', 1)[1].split('\n      - ', 1)[0]
        self.assertNotIn('continue-on-error', step)

    def test_only_known_pointer_cancel_case_is_quarantined_in_both_builds(self):
        text = (ROOT / '.github/workflows/container.yaml').read_text()
        spec = (ROOT / 'e2e-real/interactions.spec.ts').read_text()
        title = 'pointer single and multi-drag retain stream order and pointer cancellation does not write'
        self.assertEqual(spec.count("test('" + title + "'"), 1)
        self.assertEqual(sum(title in path.read_text() for path in (ROOT / 'e2e-real').glob('*.spec.ts')), 1)
        pattern = title + '$'
        real = self.real_e2e_job(text)
        # One step each, run once per matrix build (diagnostic and production).
        self.assertEqual(text.count("npm run test:e2e:real -- --grep-invert '" + pattern + "'"), 1)
        self.assertEqual(text.count("npm run test:e2e:real -- e2e-real/interactions.spec.ts --grep '" + pattern + "'"), 1)
        self.assertIn("npm run test:e2e:real -- --grep-invert '" + pattern + "'", real)
        self.assertEqual(text.count('continue-on-error: true'), 1)
        step = real.split('id: pointer_cancel\n', 1)[1].split('\n      - ', 1)[0]
        self.assertIn('continue-on-error: true', step)
        self.assertIn("npm run test:e2e:real -- e2e-real/interactions.spec.ts --grep '" + pattern + "'", step)
        self.assertIn("steps.pointer_cancel.outcome == 'failure'", real)


class WorkflowPublicationTests(unittest.TestCase):
    """ADR-35: publication and deployment scope of container.yaml."""

    def setUp(self):
        self.workflow = (ROOT / '.github/workflows/container.yaml').read_text()
        self.publish = self.workflow.split('\n  publish:\n', 1)[1]

    def test_workflow_runs_script_tests(self):
        for name in ('test_release_guard.py', 'test_deployment.py', 'test_runner.py'):
            self.assertIn('python3 -m unittest discover -s scripts -p ' + name, self.workflow)
        self.assertNotIn('name: Publication disabled', self.workflow)

    def test_publish_triggers_and_branch_scope(self):
        self.assertIn('  push:\n    branches: [main, develop]\n  pull_request:\n  workflow_dispatch:\n', self.workflow)
        self.assertNotIn('BOOTSTRAP_CONFIRMATION', self.workflow)
        condition = self.publish.split('\n    if: ', 1)[1].split('\n', 1)[0]
        scope = ("(github.event_name == 'push' || github.event_name == 'workflow_dispatch') "
                 "&& github.repository == 'Schnielz/dream-stream-list' "
                 "&& (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/develop')")
        # ADR-37: every gate passed, or (develop only) validate and real-e2e were
        # skipped because reuse proved the tree was already tested.
        gates = (" && !cancelled() && needs.build-amd64.result == 'success'"
                 " && ((needs.validate.result == 'success' && needs.real-e2e.result == 'success')"
                 " || (github.ref == 'refs/heads/develop' && needs.reuse.outputs.tested == 'true'"
                 " && needs.validate.result == 'skipped' && needs.real-e2e.result == 'skipped'))")
        self.assertEqual(condition, scope + gates)

    def test_both_images_use_the_release_tag_and_precede_deploy(self):
        publish = self.publish
        self.assertIn('tags: ghcr.io/schnielz/dream-stream-list:${{ steps.release.outputs.tag }}\n', publish)
        self.assertIn('tags: ghcr.io/schnielz/dream-stream-list-api:${{ steps.release.outputs.tag }}\n', publish)
        self.assertEqual(publish.count('push: true'), 2)
        self.assertEqual(len(re.findall(r'\btags: ', publish)), 2)
        for mutable in (':latest', ':stable', 'sha-${{'):
            self.assertNotIn(mutable, self.workflow)
        order = [publish.index(marker) for marker in (
            'homeserver-release.sh" plan', 'uses: docker/login-action@', 'name: Publish web image',
            'name: Publish API image', 'name: Deploy to homeserver')]
        self.assertEqual(order, sorted(order))
        deploy = publish.split('name: Deploy to homeserver', 1)[1]
        self.assertIn('run: bash "$GITHUB_WORKSPACE/scripts/homeserver-release.sh" deploy', deploy)
        # #346: the deploy host comes from a masked secret, never from the repository.
        # The entry must be a real YAML mapping entry under env:, not a stray
        # prefixed line (a leading '+' made the whole workflow file invalid).
        self.assertIn('        env:\n          DSL_DEPLOY_TARGET: ${{ secrets.DSL_DEPLOY_TARGET }}\n', deploy)
        self.assertNotRegex(self.workflow, r'(?m)^\+')
        self.assertNotRegex(self.workflow, r'\b(192\.168|10\.\d+|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+')
        # Deployment only through the script's forced SSH command.
        self.assertNotRegex(self.workflow, r'\bssh\b')
        self.assertNotIn('homelab-apply', self.workflow)


SHA = 'a' * 40
NEWER = 'b' * 40
SSH_ARGS = ['-i', '/deployer/id_ed25519', '-o', 'IdentitiesOnly=yes', '-o', 'UserKnownHostsFile=/deployer/known_hosts',
            '-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', 'deployer@deploy-host.invalid']
STUBS = {
    # Fails `imagetools inspect` for every image named in $MISSING.
    'docker': 'for m in $MISSING; do [[ "${@: -1}" == "$m:"* ]] && exit 1; done; exit 0',
    'git': '[[ -n "$GIT_FAILS" ]] && exit 2; printf "%s\\t%s\\n" "$HEAD_SHA" "${@: -1}"',
    'ssh': 'exit "$SSH_STATUS"',
}


class HomeserverReleaseTests(unittest.TestCase):
    """ADR-35 deploy path with stubbed git, docker and ssh (no network)."""

    def run_script(self, mode, ref='refs/heads/main', sha=SHA, head=SHA, missing=(), git_fails=False, ssh_status=0,
                   target='deployer@deploy-host.invalid'):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log = root / 'calls'
            for name, body in STUBS.items():
                (root / name).write_text('#!/usr/bin/env bash\n'
                                         'printf "%s\\037" ' + name + ' "$@" >> "$CALL_LOG"; echo >> "$CALL_LOG"\n'
                                         + body + '\n')
                (root / name).chmod(0o755)
            env = {'PATH': f"{root}:{os.environ['PATH']}", 'CALL_LOG': str(log), 'GITHUB_REF': ref,
                   'GITHUB_SHA': sha, 'HEAD_SHA': head, 'MISSING': ' '.join(missing),
                   'GIT_FAILS': '1' if git_fails else '', 'SSH_STATUS': str(ssh_status)}
            if target is not None: env['DSL_DEPLOY_TARGET'] = target
            result = subprocess.run(['bash', str(ROOT / 'scripts/homeserver-release.sh'), mode],
                                    env=env, capture_output=True, text=True)
            calls = ([line.rstrip('\037').split('\037') for line in log.read_text().splitlines()]
                     if log.exists() else [])
            return result, calls

    def test_plan_derives_lowercase_branch_sha_tag_and_stack(self):
        for ref, tag, stack in (('refs/heads/main', 'main-' + SHA, 'dsl-prod'),
                                ('refs/heads/develop', 'develop-' + SHA, 'dsl-staging')):
            with self.subTest(ref=ref):
                result, calls = self.run_script('plan', ref=ref)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, f'tag={tag}\nstack={stack}\n')
                self.assertRegex(tag, r'^[a-z0-9._-]+$')
                self.assertEqual(calls, [])

    def test_other_refs_and_invalid_shas_are_refused(self):
        for ref in ('refs/heads/feature', 'refs/tags/main', 'refs/pull/1/merge', 'refs/heads/main\n', ''):
            with self.subTest(ref=ref):
                self.assertNotEqual(self.run_script('plan', ref=ref)[0].returncode, 0)
        for sha in ('abc', 'A' * 40, SHA + '\n', SHA[:39], SHA + 'a', ''):
            with self.subTest(sha=sha):
                result, calls = self.run_script('deploy', sha=sha)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(calls, [])

    def test_deploy_verifies_images_rechecks_head_then_uses_forced_command(self):
        for ref, branch, stack in (('refs/heads/main', 'main', 'dsl-prod'),
                                   ('refs/heads/develop', 'develop', 'dsl-staging')):
            with self.subTest(ref=ref):
                result, calls = self.run_script('deploy', ref=ref)
                self.assertEqual(result.returncode, 0, result.stderr)
                tag = f'{branch}-{SHA}'
                self.assertEqual(calls, [
                    ['docker', 'buildx', 'imagetools', 'inspect', 'ghcr.io/schnielz/dream-stream-list:' + tag],
                    ['docker', 'buildx', 'imagetools', 'inspect', 'ghcr.io/schnielz/dream-stream-list-api:' + tag],
                    ['git', 'ls-remote', '--exit-code', '--refs', 'origin', 'refs/heads/' + branch],
                    ['ssh', *SSH_ARGS, f'deploy {stack} {tag}'],
                ])

    def test_superseded_commit_skips_deployment_successfully(self):
        result, calls = self.run_script('deploy', head=NEWER)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Superseded', result.stdout)
        self.assertNotIn('ssh', [call[0] for call in calls])

    def test_missing_image_or_unreadable_branch_fails_without_deploying(self):
        for kwargs in ({'missing': ['ghcr.io/schnielz/dream-stream-list']},
                       {'missing': ['ghcr.io/schnielz/dream-stream-list-api']},
                       {'git_fails': True}):
            with self.subTest(case=repr(kwargs)):
                result, calls = self.run_script('deploy', **kwargs)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn('ssh', [call[0] for call in calls])

    def test_missing_or_foreign_deploy_target_is_refused_before_any_call(self):
        # #346: the host comes only from the DSL_DEPLOY_TARGET secret; only user deployer.
        for target in (None, '', 'root@deploy-host.invalid', 'deploy-host.invalid', 'deployer@',
                       'deployer@host;id', 'deployer@host extra', 'deployer@-oProxyCommand=x', 'deployer@host\n'):
            with self.subTest(target=target):
                result, calls = self.run_script('deploy', target=target)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(calls, [])
        result, calls = self.run_script('plan', target=None)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_failed_forced_command_fails_the_job(self):
        self.assertEqual(self.run_script('deploy', ssh_status=1)[0].returncode, 1)

    def test_unknown_mode_is_refused(self):
        for mode in ('', 'apply', 'deploy-now'):
            with self.subTest(mode=mode):
                result, calls = self.run_script(mode)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(calls, [])

    def test_script_has_a_single_deploy_path_and_no_mutable_tags(self):
        script = (ROOT / 'scripts/homeserver-release.sh').read_text()
        code = '\n'.join(line for line in script.splitlines() if not line.lstrip().startswith('#'))
        self.assertEqual(len(re.findall(r'\bssh\b', code)), 1)
        self.assertIn('"deploy $stack $tag"', code)
        for forbidden in ('latest', 'stable', 'docker.sock', 'DOCKER_HOST', 'eval ', 'compose'):
            self.assertNotIn(forbidden, code)
        self.assertNotRegex(script, r'\d+\.\d+\.\d+\.\d+')


if __name__ == '__main__': unittest.main()
