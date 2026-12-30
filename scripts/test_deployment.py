import json
import re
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

    def service(self, name):
        """Body of one top-level service block of the Compose template."""
        services = self.source.split('\nnetworks:\n', 1)[0]
        body = services.split(f'\n  {name}:\n', 1)[1]
        body = re.split(r'\n  [a-z-]+:\n', body, maxsplit=1)[0]
        return '\n'.join(line for line in body.splitlines() if not line.strip().startswith('#'))

    def top_level(self, name):
        body = self.source.split(f'\n{name}:\n', 1)[1]
        return re.split(r'\n[a-z]+:\n', body, maxsplit=1)[0]

    def test_only_web_has_a_publishable_edge_network(self):
        # An internal-only endpoint does not exercise the intended host-port path.
        web, api, networks = self.service('web'), self.service('api'), self.top_level('networks')
        self.assertIn('networks: [application, edge]', web)
        # ADR-31 + ADR-33: the API joins the internal media and push networks,
        # never an egress or NAS network.
        self.assertIn('networks: [application, media-internal, push]', api)
        for name in ('api', 'preview', 'media', 'push-relay'):
            self.assertNotIn('ports:', self.service(name))
        for forbidden in ('egress', 'nas'):
            self.assertNotIn(forbidden, api.split('networks: [', 1)[1].split(']', 1)[0])
        self.assertIn('  application:\n    internal: true', networks)
        self.assertIn('  edge:', networks)
        edge = networks.split('  edge:', 1)[1].split('\n  egress:', 1)[0]
        self.assertNotIn('internal: true', edge)

    def test_only_preview_has_internet_egress_and_no_data(self):
        # ADR-25: the API stays internal; only the stateless preview service
        # joins the egress bridge, without ports, volumes or secrets.
        body = self.service('preview')
        networks = self.top_level('networks')
        self.assertIn('networks: [application, egress]', body)
        for forbidden in ('ports:', 'volumes:', 'secrets:', 'DATABASE', 'ORIGIN', 'edge', 'media'):
            self.assertNotIn(forbidden, body)
        self.assertIn('image: *api-image', body)
        self.assertIn('read_only: true', body)
        self.assertIn('cap_drop: [ALL]', body)
        egress = networks.split('  egress:', 1)[1].split('\n  media-internal:', 1)[0]
        self.assertNotIn('internal: true', egress)
        # ADR-33 adds push-egress; the preview network name itself stays at three.
        self.assertEqual(len(re.findall(r'(?<![-\w])egress(?![-\w])', self.source)), 3)
        self.assertIn('DREAM_STREAM_LINK_PREVIEW_ORIGIN: http://preview:3001', self.source)

    def test_push_relay_is_stateless_with_its_own_egress_reachable_only_by_api(self):
        # ADR-33 §9: push-relay runs the reviewed API image with another
        # command, no ports, volumes, database or secrets; the internal push
        # network joins exactly api and push-relay, push-egress only the relay.
        services = self.source.split('\nnetworks:\n', 1)[0]
        body = self.service('push-relay')
        networks = self.top_level('networks')
        self.assertIn('image: *api-image', body)
        self.assertIn("command: ['node', 'apps/api/dist/push-relay-server.js']", body)
        self.assertIn('networks: [push, push-egress]', body)
        for forbidden in ('ports:', 'volumes:', 'secrets:', 'DATABASE', 'ORIGIN', 'edge', 'application', 'media', 'nas'):
            self.assertNotIn(forbidden, body)
        for required in ('read_only: true', 'cap_drop: [ALL]', "no-new-privileges:true",
                         'mem_limit: 96m', 'pids_limit: 32'):
            self.assertIn(required, body)
        push = networks.split('  push:\n', 1)[1].split('\n  push-egress:', 1)[0]
        self.assertIn('internal: true', push)
        push_egress = networks.split('  push-egress:', 1)[1]
        self.assertNotIn('internal: true', push_egress)
        joined = re.findall(r'^  ([a-z-]+):\n(?:    .*\n|      .*\n|        .*\n|\n)*?    networks: \[([^\]]*)\]', services, re.MULTILINE)
        members = {name: [n.strip() for n in nets.split(',')] for name, nets in joined}
        self.assertEqual(sorted(name for name, nets in members.items() if 'push' in nets), ['api', 'push-relay'])
        self.assertEqual([name for name, nets in members.items() if 'push-egress' in nets], ['push-relay'])
        self.assertEqual(sorted(members), ['api', 'media', 'preview', 'push-relay', 'web'])
        # ADR-31 next to ADR-33: media-internal and nas never carry push traffic.
        self.assertEqual(sorted(name for name, nets in members.items() if 'media-internal' in nets), ['api', 'media'])
        self.assertEqual([name for name, nets in members.items() if 'nas' in nets], ['media'])
        for name, nets in members.items():
            if name != 'push-relay':
                self.assertNotIn('push-egress', nets)
        self.assertIn('DREAM_STREAM_PUSH_RELAY_ORIGIN: http://push-relay:3002', self.source)

    def test_media_reaches_only_api_and_nas_and_alone_holds_minio_secrets(self):
        # ADR-31 §6 and Phase-0 results: own internal net with the API,
        # pre-created nas bridge, external SSD cache volume, file secrets.
        media, api = self.service('media'), self.service('api')
        self.assertIn('networks: [media-internal, nas]', media)
        self.assertIn('image: *api-image', media)
        self.assertIn("command: ['node', 'apps/api/dist/media-server.js']", media)
        for hardening in ("user: '1000:1000'", 'read_only: true', 'cap_drop: [ALL]',
                          "security_opt: ['no-new-privileges:true']", 'mem_limit: 640m',
                          'pids_limit: 64', 'restart: unless-stopped'):
            self.assertIn(hardening, media)
        for forbidden in ('ports:', 'sqlite-data', 'DATABASE', '/data', 'depends_on'):
            self.assertNotIn(forbidden, media)
        self.assertIn('DREAM_STREAM_MEDIA_S3_ENDPOINT: http://192.168.1.20:9090', media)
        self.assertIn('DREAM_STREAM_MEDIA_S3_REGION: us-east-1', media)
        self.assertIn('secrets: [minio_access_key, minio_secret_key, media_internal_key]', media)
        self.assertIn('source: media-cache\n        target: /cache', media)
        # The API gets the internal key only, no MinIO credential and no NAS route.
        self.assertIn('secrets: [media_internal_key]', api)
        self.assertIn('DREAM_STREAM_MEDIA_ORIGIN: http://media:3002', api)
        self.assertNotIn('minio', api.lower())
        self.assertNotIn('depends_on', api)
        for name in ('web', 'preview', 'push-relay'):
            self.assertNotIn('media', self.service(name))
        # media env path, media secrets list, top-level secret and its file only.
        self.assertEqual(self.source.count('minio_access_key'), 4)
        networks, volumes, secrets = self.top_level('networks'), self.top_level('volumes'), self.top_level('secrets')
        self.assertIn('  media-internal:\n    internal: true', networks)
        self.assertIn('  nas:\n    external: true\n    name: dream-stream-nas', networks)
        self.assertIn('  media-cache:\n    external: true\n    name: dream-stream-media-cache', volumes)
        for name in ('minio_access_key', 'minio_secret_key', 'media_internal_key'):
            self.assertIn(f'  {name}:\n    file: /mnt/usb1/dream-stream/secrets/{name}', secrets)

    def test_nginx_image_route_repeats_every_v1_directive(self):
        # ADR-31 §10: a regex location overrides `location /v1/`; it must
        # carry all its directives, the larger body and no request buffering,
        # and come before the dot-file and file-extension regex locations.
        conf = (ROOT / 'docker/nginx.conf').read_text()
        v1 = conf.split('location /v1/ {', 1)[1].split('\n    }', 1)[0]
        image = conf.split('location ~ ^/v1/streams/[^/]+/images/[^/]+$ {', 1)[1].split('\n    }', 1)[0]
        directives = [line.strip() for line in v1.splitlines()
                      if line.strip() and not line.strip().startswith('#')]
        self.assertEqual(len(directives), 8)
        for directive in directives:
            self.assertIn(directive, image)
        for directive in ('client_max_body_size 11m;', 'client_body_timeout 15s;',
                          'proxy_request_buffering off;', 'proxy_set_header X-Forwarded-For "";'):
            self.assertIn(directive, image)
        self.assertLess(conf.index('/images/[^/]+$'), conf.index('location ~ /\\.'))
        self.assertLess(conf.index('/images/[^/]+$'), conf.index('location ~* \\.('))
        self.assertIn('client_max_body_size 16k;', conf.split('server {', 1)[0])
        self.assertNotIn('/internal', conf)

    def test_nginx_share_and_service_worker_routes(self):
        conf = (ROOT / 'docker/nginx.conf').read_text()
        sw = conf.split('location = /sw.js {', 1)[1].split('\n    }', 1)[0]
        share = conf.split('location = /share {', 1)[1].split('\n    }', 1)[0]
        self.assertIn('add_header Cache-Control "no-cache";', sw)
        self.assertIn('try_files $uri =404;', sw)
        self.assertIn('client_max_body_size 41m;', share)
        self.assertIn('if ($request_method = POST) { return 303 /share?failed=1; }', share)
        # Behind the TLS proxy nginx only sees http on 8080: redirects must be
        # relative, or the browser lands on http://<host>:8080/… (staging finding).
        server = conf.split('server {', 1)[1].split('location', 1)[0]
        self.assertIn('absolute_redirect off;', server)
        self.assertIn('try_files $uri /index.html;', share)
        self.assertIn('add_header Cache-Control "no-cache";', share)
        self.assertLess(conf.index('location = /share {'), conf.index('location ~ /\\.'))
        self.assertLess(conf.index('location = /share {'), conf.index('location ~* \\.('))

    def nginx_locations(self):
        """Location header -> body for every location of the nginx server."""
        conf = (ROOT / 'docker/nginx.conf').read_text()
        blocks = {}
        for match in re.finditer(r'^    location (.+?) \{(.*)$', conf, re.MULTILINE):
            name, rest = match[1], match[2].rstrip()
            blocks[name] = rest[:-1] if rest.endswith('}') else conf[match.end():].split('\n    }', 1)[0]
        return conf, blocks

    def security_headers(self):
        headers = {}
        for line in (ROOT / 'docker/security-headers.conf').read_text().splitlines():
            if not line.strip() or line.startswith('#'):
                continue
            match = re.fullmatch(r'add_header ([A-Za-z-]+) "([^"$\\]*)" always;', line)
            self.assertIsNotNone(match, line)
            self.assertNotIn(match[1], headers)
            headers[match[1]] = match[2]
        return headers

    def test_security_headers_on_every_app_location_and_never_on_the_api(self):
        conf, blocks = self.nginx_locations()
        include = 'include /etc/nginx/security-headers.conf;'
        api = {'= /health', '/v1/', '~ ^/v1/streams/[^/]+/images/[^/]+$'}
        self.assertEqual(len(blocks), 11)
        self.assertLessEqual(api, set(blocks))
        for name, body in blocks.items():
            with self.subTest(location=name):
                self.assertEqual(body.count(include), 0 if name in api else 1)
        # An include on server level would leak the app policy into /health.
        self.assertEqual(conf.count(include), len(blocks) - len(api))
        for name in self.security_headers():
            self.assertNotIn('add_header ' + name, conf)
        self.assertIn('COPY docker/security-headers.conf /etc/nginx/security-headers.conf',
                      (ROOT / 'Dockerfile').read_text())
        self.assertIn('\n!docker/security-headers.conf\n', (ROOT / '.dockerignore').read_text())

    def test_content_security_policy_allows_only_what_the_app_uses(self):
        headers = self.security_headers()
        self.assertEqual(set(headers), {'Content-Security-Policy', 'X-Content-Type-Options',
                                        'Referrer-Policy', 'X-Frame-Options'})
        self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')
        self.assertEqual(headers['Referrer-Policy'], 'no-referrer')
        self.assertEqual(headers['X-Frame-Options'], 'DENY')
        directives = {}
        for part in headers['Content-Security-Policy'].split(';'):
            name, *sources = part.split()
            self.assertNotIn(name, directives)
            directives[name] = sources
        self.assertEqual(directives, {
            'default-src': ["'none'"],
            'script-src': ["'self'"],
            'style-src': ["'self'", "'unsafe-inline'"],
            'img-src': ["'self'", 'blob:'],
            'font-src': ["'self'"],
            'connect-src': ["'self'"],
            'worker-src': ["'self'"],
            'manifest-src': ["'self'"],
            'object-src': ["'none'"],
            'base-uri': ["'self'"],
            'form-action': ["'self'"],
            'frame-ancestors': ["'none'"],
        })

    def test_production_build_keeps_optimizations_without_inline_script(self):
        angular = json.loads((ROOT / 'apps/web/angular.json').read_text())
        production = angular['projects']['web']['architect']['build']['configurations']['production']
        self.assertEqual(production['optimization'],
                         {'scripts': True, 'styles': {'minify': True, 'inlineCritical': False}, 'fonts': True})

    def test_publish_queue_preserves_latest_when_builds_finish_out_of_order(self):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        publish = workflow.split("\n  publish:\n", 1)[1]
        concurrency = publish.split("\n    concurrency:\n", 1)[1].split("\n    steps:\n", 1)[0]
        settings = dict(line.strip().split(": ", 1) for line in concurrency.strip().splitlines())
        self.assertEqual(settings, {"group": "deploy-${{ github.ref_name }}", "cancel-in-progress": "false", "queue": "max"})

        # A is active, C (latest head) finishes building before older B.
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
        # The superseded recheck deploys only the current branch head, so B skips.
        self.assertEqual([run for run in pending if run == "C"], ["C"])

    def test_workflow_permissions_are_minimal_and_deploy_branch_path_is_gone(self):
        workflow = (ROOT / ".github/workflows/container.yaml").read_text()
        self.assertIn("\npermissions:\n  contents: read\n\n", workflow)
        publish = workflow.split("\n  publish:\n", 1)[1]
        permissions = publish.split("\n    permissions:\n", 1)[1].split("\n    concurrency:\n", 1)[0]
        lines = [line.strip() for line in permissions.splitlines() if line.strip() and not line.strip().startswith("#")]
        self.assertEqual(lines, ["contents: read", "packages: write"])
        self.assertEqual(workflow.count("packages: write"), 1)
        for forbidden in ("contents: write", "actions: read", "id-token: write", "always()"):
            self.assertNotIn(forbidden, workflow)
        # ADR-35 retires the Portainer deploy branch and the digest commit path.
        for retired in ("refs/heads/deploy", "origin/deploy", "--deployed", "git worktree", "gh api --method PATCH",
                        "release-preflight.sh", "guard-release-tags", "portainer"):
            self.assertNotIn(retired, workflow.lower() if retired == "portainer" else workflow)
        self.assertFalse((ROOT / "scripts/release-preflight.sh").exists())
        self.assertIn("needs: [reuse, validate, real-e2e, build-amd64]", publish)
        self.assertIn("environment: ${{ github.ref == 'refs/heads/main' && 'production' || 'staging' }}", publish)

    def test_reference_model_is_amd64_and_points_to_homelab_apps(self):
        platforms = re.findall(r"^\s+platform: (\S+)$", self.source, re.MULTILINE)
        self.assertEqual(len(platforms), 5)
        self.assertEqual(set(platforms), {"linux/amd64"})
        header = self.source.split("\nservices:\n", 1)[0]
        for required in ("ADR-35", "REFERENCE MODEL", "Schnielz/homelab-apps", "stacks/dsl-prod", "stacks/dsl-staging"):
            self.assertIn(required, header)


if __name__ == "__main__":
    unittest.main()
