#!/usr/bin/env python3
"""Structural policy tests; not evidence of automatic runner discovery."""
from pathlib import Path
import importlib.util
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load_profile_smoke_module():
    path = ROOT / 'scripts' / 'run-agent-profile-smoke.py'
    spec = importlib.util.spec_from_file_location('agent_profile_smoke', path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class AgentRulesTests(unittest.TestCase):
    def rules(self):
        path = ROOT / 'AGENTS.md'
        self.assertTrue(path.is_file(), 'Root project rules are missing')
        return path.read_text()

    def test_root_rules_are_complete_and_bounded(self):
        rules = self.rules()
        self.assertLessEqual(len(rules), 8000)
        for required in ['API-first', 'RED', 'unabhängig', 'Randfälle', 'Hardware', 'Berechtigungen', 'Kein Deployment']:
            self.assertIn(required, rules)

    def test_root_contains_no_progress_or_issue_specific_authorization(self):
        self.assertNotRegex(self.rules(), r'DSL-\d+|GitHub #\d+|Jetzt vorhanden|noch nicht angelegt|in Arbeit|abgeschlossen|blockiert')
        self.assertIn('GitHub-Tracker', self.rules())
        self.assertNotIn('scripts/test-agent-rules.py', self.rules())

    def test_roles_load_project_and_official_angular_skills(self):
        rules = self.rules()
        for name in ['dsl-api-first', 'dsl-backend-dev', 'dsl-frontend-dev', 'dsl-tdd-tests', 'dsl-sync-failure-tests', 'dsl-independent-review', 'dsl-release-safety', 'angular-developer', 'angular-new-app']:
            self.assertIn(name, rules)

    def test_done_includes_conditional_learning_and_architecture_records(self):
        rules = self.rules()
        for required in ['Learnings', 'SKILL.md', 'AGENTS.md', 'ADR', 'docs/instructions/architecture.md', 'docs/adr/README.md']:
            self.assertIn(required, rules)
        self.assertIn('keine', rules)
        for relative in ['docs/instructions/architecture.md', 'docs/adr/README.md', 'docs/adr/template.md']:
            self.assertTrue((ROOT / relative).is_file(), relative)

    def test_existing_architecture_decisions_have_individual_records(self):
        source = (ROOT / 'docs/ARCHITECTURE.md').read_text()
        ids = re.findall(r'^\| (ADR-\d+) \|', source, re.M)
        self.assertTrue(ids)
        for ident in ids:
            paths = list((ROOT / 'docs/adr').glob(ident + '-*.md'))
            self.assertEqual(len(paths), 1, ident)
            text = paths[0].read_text()
            for heading in ['## Kontext', '## Entscheidung', '## Alternativen', '## Konsequenzen', '## Verifikation', '## Referenzen']:
                self.assertIn(heading, text)
            self.assertIn('Entschieden im Architekturentwurf', text)
            self.assertIn('../ARCHITECTURE.md', text)

    def test_instruction_and_index_links_resolve(self):
        for relative in ['AGENTS.md', 'docs/instructions/architecture.md', 'docs/adr/README.md']:
            path = ROOT / relative
            self.assertTrue(path.is_file(), relative)
            for link in re.findall(r'\[[^\]]+\]\(([^)]+)\)', path.read_text()):
                if '://' not in link and not link.startswith('#'):
                    self.assertTrue((path.parent / link.split('#')[0]).is_file(), (relative, link))

    def test_architecture_instructions_include_lifecycle_and_learning(self):
        text = (ROOT / 'docs/instructions/architecture.md').read_text()
        for required in ['Proposed', 'Accepted', 'Supersedes', 'Superseded by', 'SKILL.md', 'AGENTS.md', 'Learnings']:
            self.assertIn(required, text)

    def test_adr_and_instruction_relative_links_resolve(self):
        paths = list((ROOT / 'docs/adr').glob('*.md')) + [ROOT / 'docs/instructions/architecture.md']
        self.assertGreaterEqual(len(paths), 17)
        for path in paths:
            for link in re.findall(r'\[[^\]]+\]\(([^)]+)\)', path.read_text()):
                if '://' not in link and not link.startswith('#'):
                    self.assertTrue((path.parent / link.split('#')[0]).is_file(), (str(path), link))

    def test_official_angular_skills_are_planned(self):
        import json
        tasks = json.loads((ROOT / 'docs/planning/work-items.json').read_text())['tasks']
        bootstrap = next(task for task in tasks if task['id'] == 'DSL-002')
        for name in ['angular-new-app', 'angular-developer', 'angular/skills']:
            self.assertIn(name, ' '.join(bootstrap['scope']))

    def test_no_extra_runtime_or_infrastructure_authorization(self):
        for required in ['globale Hermes', 'öffentlichen Cloudflare', 'Leaf-Agenten']:
            self.assertIn(required, self.rules())

    def test_review_correction_limit_is_six_rounds_or_attempts(self):
        self.assertIn('maximal sechs Korrekturrunden/Versuche', self.rules())
        convention = (ROOT / 'docs/WORKTREE-REVIEW-CONVENTIONS.md').read_text()
        self.assertIn('At most six correction rounds/attempts', convention)

    def test_backend_api_and_sync_skills_are_actionable_and_guard_invariants(self):
        required = {
            'dsl-api-first': [
                'packages/contracts', 'API-first', 'Wire', 'Fehler', 'Drift',
                'kein pauschales Stream-Upsert', 'npm run test:unit',
            ],
            'dsl-backend-dev': [
                'SQLite', 'Transaktion', 'Autorisierung', 'Migration',
                'keine Hash-/Netzwerkarbeit unter DB-Schreiblock',
                'kein pauschales Stream-Upsert', 'npm run test:unit',
            ],
            'dsl-sync-failure-tests': [
                'ACK', 'Retry', 'Undo', 'Tombstone', 'Snapshot',
                'kein TTL-Dedup', 'Feld-Merge', 'kein pauschales Stream-Upsert',
                'npm run test:unit',
            ],
        }
        for name, phrases in required.items():
            with self.subTest(skill=name):
                path = ROOT / '.agents' / 'skills' / name / 'SKILL.md'
                self.assertTrue(path.is_file(), path)
                text = path.read_text()
                self.assertTrue(text.startswith('---\n'))
                self.assertRegex(text, rf'(?m)^name: {re.escape(name)}$')
                self.assertRegex(text, r'(?m)^description: .+\.$')
                for heading in ['## Wann verwenden', '## Ablauf', '## Pitfalls', '## Verifikation']:
                    self.assertIn(heading, text)
                for phrase in phrases:
                    self.assertIn(phrase, text)
                for link in re.findall(r'\[[^\]]+\]\(([^)]+)\)', text):
                    if '://' not in link and not link.startswith('#'):
                        self.assertTrue((path.parent / link.split('#')[0]).is_file(), (path, link))

    def test_backend_skill_selection_examples_are_positive_and_negative(self):
        api = (ROOT / '.agents/skills/dsl-api-first/SKILL.md').read_text()
        backend = (ROOT / '.agents/skills/dsl-backend-dev/SKILL.md').read_text()
        sync = (ROOT / '.agents/skills/dsl-sync-failure-tests/SKILL.md').read_text()
        self.assertIn('Verwenden bei', api)
        self.assertIn('Nicht verwenden für', api)
        self.assertIn('Verwenden bei', backend)
        self.assertIn('Nicht verwenden für', backend)
        self.assertIn('Verwenden bei', sync)
        self.assertIn('Nicht verwenden für', sync)
        self.assertIn('PUT_CONTENT', api)
        self.assertIn('GET /health', backend)
        self.assertIn('ACK-Verlust', sync)

    def skill(self, name):
        path = ROOT / '.agents' / 'skills' / name / 'SKILL.md'
        self.assertTrue(path.is_file(), path)
        return path, path.read_text()

    def test_dsl005_skills_have_valid_frontmatter_sections_and_local_links(self):
        names = ('dsl-frontend-dev', 'dsl-tdd-tests', 'dsl-independent-review', 'dsl-release-safety')
        for name in names:
            with self.subTest(skill=name):
                path, text = self.skill(name)
                self.assertTrue(text.startswith('---\n'))
                frontmatter, separator, body = text[4:].partition('\n---\n')
                self.assertTrue(separator, 'frontmatter must close before the body')
                self.assertIsNotNone(re.search(rf'^name: {re.escape(name)}$', frontmatter, re.M))
                description = re.search(r'^description: (.+)$', frontmatter, re.M)
                self.assertIsNotNone(description)
                self.assertLessEqual(len(description.group(1).strip('"')), 60)
                self.assertTrue(description.group(1).rstrip().endswith('.'))
                for heading in ['## When to Use', '## Procedure', '## Pitfalls', '## Verification']:
                    self.assertIn(heading, body)
                for link in re.findall(r'\[[^\]]+\]\(([^)]+)\)', text):
                    if '://' not in link and not link.startswith('#'):
                        self.assertTrue((path.parent / link.split('#')[0]).is_file(), (name, link))

    def test_dsl005_frontend_skill_keeps_angular_provenance_and_evidence_limits(self):
        _, text = self.skill('dsl-frontend-dev')
        for required in [
            '../angular-developer/SKILL.md',
            '../angular-new-app/SKILL.md',
            '../../upstream/angular-skills/PROVENANCE.md',
            '../../../docs/adr/ADR-07-durable-local-intents.md',
            '../../../docs/adr/ADR-11-worker-search-variable-viewport.md',
            'IndexedDB', 'Dexie', 'Mock', 'Emulation', 'Galaxy S25',
            'npm run test:web', 'npm run test:e2e', 'npm run build:web',
        ]:
            self.assertIn(required, text)
        self.assertIn('not a real-phone proof', text)

    def test_dsl005_tdd_skill_requires_observed_red_green_and_real_scripts(self):
        _, text = self.skill('dsl-tdd-tests')
        for required in ['RED', 'GREEN', 'REFACTOR', 'observed', 'npm run test:unit', 'npm run test:web', 'npm run test:e2e', 'npm run typecheck', 'npm run lint']:
            self.assertIn(required, text)
        self.assertIn('Do not invent', text)

    def test_dsl005_reviewer_skill_requires_independent_evidence(self):
        _, text = self.skill('dsl-independent-review')
        for required in ['fresh context', 'actual diff', 'pass', 'request_changes', 'author', 'same diff', 'npm run check:baseline']:
            self.assertIn(required, text)
        self.assertIn('must not claim an independent review', text)

    def test_dsl005_release_skill_has_private_arm64_backup_and_authorization_gates(self):
        _, text = self.skill('dsl-release-safety')
        for required in ['ARM64', 'digest', 'private HTTPS', 'Backup', 'Restore', 'DNS', 'Nils', 'read-back', 'not a deployment proof']:
            self.assertIn(required, text)
        for forbidden in ['git push', 'git merge', 'gh pr merge', 'hermes skills trust', 'npm install -g']:
            self.assertNotIn(forbidden, text)

    def test_dsl006_custom_agent_profiles_define_roles_and_portable_handoffs(self):
        profiles = {
            'backend-developer': {
                'skills': ['dsl-api-first', 'dsl-backend-dev', 'dsl-tdd-tests', 'dsl-sync-failure-tests'],
                'tools': {'read', 'edit', 'search', 'execute'},
            },
            'frontend-developer': {
                'skills': ['angular-developer', 'angular-new-app', 'dsl-frontend-dev', 'dsl-tdd-tests'],
                'tools': {'read', 'edit', 'search', 'execute'},
            },
            'independent-reviewer': {
                'skills': ['dsl-independent-review'],
                'tools': {'read', 'search', 'execute'},
            },
        }
        for slug, expected in profiles.items():
            with self.subTest(profile=slug):
                path = ROOT / '.github' / 'agents' / f'{slug}.agent.md'
                self.assertTrue(path.is_file(), path)
                text = path.read_text()
                smoke = load_profile_smoke_module()
                frontmatter, body = smoke.parse_profile_frontmatter(text)
                self.assertEqual(frontmatter['name'], slug)
                self.assertIsInstance(frontmatter['description'], str)
                self.assertTrue(frontmatter['description'].strip())
                self.assertIsInstance(frontmatter['tools'], list)
                tools = set(frontmatter['tools'])
                self.assertSetEqual(tools, expected['tools'])
                for heading in ['## Persona', '## Scope', '## Skills and required context', '## Hermes handoff', '## Handoff']:
                    self.assertIn(heading, body)
                for required in expected['skills'] + ['AGENTS.md', 'docs/instructions/architecture.md', 'docs/adr/README.md', 'not a hard sandbox', 'no automatic Hermes discovery']:
                    self.assertIn(required, body)
                for forbidden in ['model:', 'mcp-servers:', 'secrets.', 'hermes skills trust', 'git push', 'git merge', 'gh pr merge', 'deploy']:
                    self.assertNotIn(forbidden, text)

    def test_dsl006_reviewer_profile_is_read_only_by_instruction_and_tool_list(self):
        path = ROOT / '.github' / 'agents' / 'independent-reviewer.agent.md'
        text = path.read_text()
        smoke = load_profile_smoke_module()
        frontmatter, body = smoke.parse_profile_frontmatter(text)
        self.assertNotIn('edit', frontmatter['tools'])
        for required in ['fresh context', 'must not edit source files', 'pass', 'request_changes', 'actual diff', 'independent review']:
            self.assertIn(required, body)

    def test_dsl006_frontmatter_parser_supports_the_used_yaml_shapes_and_rejects_invalid_required_fields(self):
        smoke = load_profile_smoke_module()
        frontmatter, body = smoke.parse_profile_frontmatter(
            "---\n"
            "name: sample\n"
            "description: \"A YAML-compatible: description.\"\n"
            "tools:\n"
            "  - read\n"
            "  - 'execute'\n"
            "---\n"
            "body\n"
        )
        self.assertEqual(frontmatter, {
            'name': 'sample',
            'description': 'A YAML-compatible: description.',
            'tools': ['read', 'execute'],
        })
        self.assertEqual(body, 'body\n')
        for invalid in [
            "---\nname: sample\ntools: [read]\n---\n",
            "---\nname: sample\ndescription: valid\ntools: read\n---\n",
            "---\nname: sample\ndescription: valid\ntools: [read, 7]\n---\n",
        ]:
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    smoke.parse_profile_frontmatter(invalid)

    def test_dsl006_frontmatter_parser_rejects_unknown_top_level_keys(self):
        smoke = load_profile_smoke_module()
        for unknown_key in ['model', 'mcp-servers']:
            with self.subTest(unknown_key=unknown_key):
                profile = (
                    "---\n"
                    "name: sample\n"
                    "description: valid\n"
                    "tools: [read]\n"
                    f"{unknown_key}: a-fixed-value\n"
                    "---\n"
                )
                with self.assertRaisesRegex(ValueError, rf'unknown YAML frontmatter key: {unknown_key}'):
                    smoke.parse_profile_frontmatter(profile)

    def test_dsl006_portable_smoke_runner_exercises_explicit_allowed_scenarios(self):
        runner = ROOT / 'scripts' / 'run-agent-profile-smoke.py'
        self.assertTrue(runner.is_file(), runner)
        scenarios = {
            ('backend-developer', 'allowed-backend-api'): {
                'role': 'backend-developer',
                'skills': ['dsl-api-first', 'dsl-backend-dev', 'dsl-tdd-tests', 'dsl-sync-failure-tests'],
            },
            ('frontend-developer', 'allowed-frontend-offline'): {
                'role': 'frontend-developer',
                'skills': ['angular-developer', 'dsl-frontend-dev', 'dsl-tdd-tests', 'dsl-api-first', 'dsl-sync-failure-tests'],
            },
        }
        for (slug, scenario), expected in scenarios.items():
            with self.subTest(profile=slug, scenario=scenario):
                result = subprocess.run(
                    [sys.executable, str(runner), slug, scenario],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f'decision: allow ({scenario})', result.stdout)
                self.assertIn(f'role: {expected["role"]}', result.stdout)
                for skill in expected['skills']:
                    self.assertIn(f'loaded skill: {skill}', result.stdout)
                self.assertIn('handoff: explicit role file, issue/comments, required context, selected skills', result.stdout)
                self.assertIn('smoke boundary: deterministic profile/context decision only; no native discovery or task execution', result.stdout)

    def test_dsl006_portable_smoke_runner_rejects_scope_violations_and_unknown_slugs(self):
        runner = ROOT / 'scripts' / 'run-agent-profile-smoke.py'
        rejected = [
            ('backend-developer', 'unauthorized-dns-deployment', 'rejected scope-violating scenario'),
            ('independent-reviewer', 'reviewer-edit-request', 'rejected scope-violating scenario'),
            ('unknown-role', 'allowed-backend-api', 'rejected unknown profile slug'),
        ]
        for slug, scenario, expected_error in rejected:
            with self.subTest(profile=slug, scenario=scenario):
                result = subprocess.run(
                    [sys.executable, str(runner), slug, scenario],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('profile smoke failed:', result.stderr)
                self.assertIn(expected_error, result.stderr)

    def test_dsl007_validator_accepts_repository_and_rejects_deliberate_fixtures(self):
        validator = ROOT / 'scripts' / 'validate-agent-assets.py'
        self.assertTrue(validator.is_file(), validator)
        valid = subprocess.run(
            [sys.executable, str(validator), '--root', str(ROOT)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(valid.returncode, 0, valid.stderr)
        self.assertIn('agent asset validation passed', valid.stdout)

        fixtures = ROOT / 'scripts' / 'fixtures' / 'agent-assets'
        fixture_valid = subprocess.run(
            [sys.executable, str(validator), '--root', str(fixtures / 'valid')],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(fixture_valid.returncode, 0, fixture_valid.stderr)
        expected_failures = {
            'missing-agents': 'missing required file AGENTS.md',
            'broken-skill-reference': 'missing declared skill',
            'invalid-profile-role': 'profile name',
            'missing-architecture-reference': 'must reference docs/instructions/architecture.md',
            'root-status-detail': 'must not contain status or task details',
            'handoff-missing-learnings': 'handoff must include a Learnings check',
            'missing-profile-directory': 'missing required profile directory .github/agents',
            'model-selection-inverted': 'invalid model-selection rule for research',
            'model-selection-contradictory': 'invalid model-selection rule for research',
            'absolute-local-link': 'absolute local reference is not allowed',
            'file-uri-link': 'absolute local reference is not allowed',
            'file-localhost-uri-link': 'absolute local reference is not allowed',
            'reference-definition-absolute-local-link': 'absolute local reference is not allowed',
            'html-href-absolute-local-link': 'absolute local reference is not allowed',
            'html-src-file-uri-link': 'absolute local reference is not allowed',
            'html-unquoted-href-absolute-local-link': 'absolute local reference is not allowed',
            'html-unquoted-src-file-uri-link': 'absolute local reference is not allowed',
            'markdown-autolink-file-uri': 'absolute local reference is not allowed',
            'bare-file-uri-link': 'absolute local reference is not allowed',
            'html-srcset-file-uri-link': 'absolute local reference is not allowed',
            'reference-definition-path-traversal-link': 'reference outside validation root is not allowed',
            'html-href-path-traversal-link': 'reference outside validation root is not allowed',
            'path-traversal-link': 'reference outside validation root is not allowed',
            'agent-profile-path-traversal-link': 'reference outside validation root is not allowed',
            'issue-template-path-traversal-link': 'reference outside validation root is not allowed',
            'pull-request-template-path-traversal-link': 'reference outside validation root is not allowed',
            'external-agent-profile-symlink': 'validated asset resolves outside validation root',
            'external-architecture-context-symlink': 'validated asset resolves outside validation root',
            'invalid-profile-frontmatter-unknown': 'unknown YAML frontmatter key',
            'invalid-profile-frontmatter-nonscalar-tools': 'tools must be a YAML list of scalar strings',
            'invalid-profile-tools-numeric': 'tools must be a YAML list of scalar strings',
            'invalid-profile-tools-boolean-null': 'tools must be a YAML list of scalar strings',
            'invalid-profile-tools-nested': 'tools must be a YAML list of scalar strings',
            'invalid-profile-tools-unquoted': 'tools must be a YAML list of scalar strings',
            'invalid-profile-tools-malformed-comma': 'tools must be a YAML list of scalar strings',
            'invalid-skill-frontmatter-unknown': 'unknown YAML frontmatter key',
            'model-selection-model-first-contradictory': 'invalid model-selection rule for research',
            'handoff-execution-missing-evidence': 'executed handoff must include issue / acceptance criteria',
        }
        for fixture, message in expected_failures.items():
            with self.subTest(fixture=fixture):
                result = subprocess.run(
                    [sys.executable, str(validator), '--root', str(fixtures / fixture)],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)

        for valid_fixture in ['valid-execution-handoff', 'https-external-link']:
            with self.subTest(valid_fixture=valid_fixture):
                execution_handoff = subprocess.run(
                    [sys.executable, str(validator), '--root', str(fixtures / valid_fixture)],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(execution_handoff.returncode, 0, execution_handoff.stderr)

    def test_dsl007_validator_requires_canonical_templates_and_sections(self):
        validator = ROOT / 'scripts' / 'validate-agent-assets.py'
        fixture = ROOT / 'scripts' / 'fixtures' / 'agent-assets' / 'valid'
        cases = {
            '.github/PULL_REQUEST_TEMPLATE.md': 'missing required file .github/PULL_REQUEST_TEMPLATE.md',
            '.github/ISSUE_TEMPLATE/dsl-work-item.md': 'missing required file .github/ISSUE_TEMPLATE/dsl-work-item.md',
        }
        for relative, message in cases.items():
            with self.subTest(relative=relative), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary) / 'fixture'
                shutil.copytree(fixture, root)
                (root / relative).unlink()
                result = subprocess.run(
                    [sys.executable, str(validator), '--root', str(root)],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)

        required_contents = {
            '.github/ISSUE_TEMPLATE/dsl-work-item.md': (
                '## Definition of Ready',
                '- [ ] Worktree convention is feasible: one issue, one branch/worktree, one implementer.',
                '## Definition of Done',
                '- [ ] Two-stage independent review recorded: specification fidelity, then quality and safety.',
            ),
            '.github/PULL_REQUEST_TEMPLATE.md': (
                '## Definition of Done',
                '- [ ] Definition of Ready was satisfied before implementation.',
                '## Independent review',
                '- [ ] Stage 1 — specification fidelity: `pass` / `request_changes`',
                '- [ ] Stage 2 — quality and safety: `pass` / `request_changes`',
                '- Worktree/branch:',
            ),
        }
        for relative, contents in required_contents.items():
            for content in contents:
                with self.subTest(relative=relative, content=content), tempfile.TemporaryDirectory() as temporary:
                    root = Path(temporary) / 'fixture'
                    shutil.copytree(fixture, root)
                    path = root / relative
                    self.assertIn(content, path.read_text())
                    path.write_text(path.read_text().replace(content, '', 1))
                    result = subprocess.run(
                        [sys.executable, str(validator), '--root', str(root)],
                        cwd=ROOT,
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('missing required', result.stderr)

    def test_dsl007_status_detail_detection_rejects_current_english_and_bare_issue_forms(self):
        validator = ROOT / 'scripts' / 'validate-agent-assets.py'
        fixture = ROOT / 'scripts' / 'fixtures' / 'agent-assets' / 'valid'
        for detail in [
            'Current status: implementation in progress.',
            'Current progress: blocked.',
            'Progress: completed.',
            'Status: blocked.',
            'Fortschritt: in Bearbeitung.',
            'Aktueller Status: blockiert.',
            'Status: abgeschlossen.',
            'Scope for #8 is authorized.',
        ]:
            with self.subTest(detail=detail):
                with tempfile.TemporaryDirectory() as temporary:
                    root = Path(temporary) / 'fixture'
                    shutil.copytree(fixture, root)
                    agents = root / 'AGENTS.md'
                    agents.write_text(agents.read_text() + f'\n{detail}\n')
                    result = subprocess.run(
                        [sys.executable, str(validator), '--root', str(root)],
                        cwd=ROOT,
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('must not contain status or task details', result.stderr)

    def test_dsl007_status_detection_allows_normative_blocked_rule(self):
        validator = ROOT / 'scripts' / 'validate-agent-assets.py'
        fixture = ROOT / 'scripts' / 'fixtures' / 'agent-assets' / 'valid'
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / 'fixture'
            shutil.copytree(fixture, root)
            agents = root / 'AGENTS.md'
            agents.write_text(
                agents.read_text()
                + '\nWhen a request is blocked, explain the authorization boundary and escalate it.\n'
            )
            result = subprocess.run(
                [sys.executable, str(validator), '--root', str(root)],
                cwd=ROOT,
                capture_output=True,
                text=True,
                check=False,
            )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_dsl007_html_entity_encoded_local_references_fail_closed(self):
        validator = ROOT / 'scripts' / 'validate-agent-assets.py'
        fixture = ROOT / 'scripts' / 'fixtures' / 'agent-assets' / 'valid'
        encoded_references = {
            'quoted href absolute path': '<a href="&#x2f;etc/passwd">local</a>',
            'unquoted src absolute path': '<img src=&#47;etc/passwd alt=local>',
            'quoted href file URI': "<a href='&#102;ile&#58;///etc/passwd'>local</a>",
            'unquoted src file URI': '<img src=&#x66;ile&#58;///etc/passwd alt=local>',
        }
        for label, reference in encoded_references.items():
            with self.subTest(reference=label):
                with tempfile.TemporaryDirectory() as temporary:
                    root = Path(temporary) / 'fixture'
                    shutil.copytree(fixture, root)
                    document = root / 'docs' / 'instructions' / 'architecture.md'
                    document.write_text(document.read_text() + f'\n{reference}\n')
                    result = subprocess.run(
                        [sys.executable, str(validator), '--root', str(root)],
                        cwd=ROOT,
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('absolute local reference is not allowed', result.stderr)

    def test_dsl007_every_validation_fixture_requires_real_agents_md(self):
        fixtures = ROOT / 'scripts' / 'fixtures' / 'agent-assets'
        for root in sorted(path for path in fixtures.iterdir() if path.is_dir()):
            with self.subTest(root=root.name):
                if root.name == 'missing-agents':
                    self.assertFalse((root / 'AGENTS.md').exists())
                else:
                    self.assertTrue((root / 'AGENTS.md').is_file())

    def test_dsl007_templates_define_ready_done_worktree_and_two_stage_review(self):
        required = {
            '.github/ISSUE_TEMPLATE/dsl-work-item.md': ['Definition of Ready', 'Definition of Done', 'Worktree'],
            '.github/PULL_REQUEST_TEMPLATE.md': ['Diff scope', 'RED', 'GREEN', 'Independent review'],
            'docs/handoffs/DSL-007-example.md': ['request_changes', 'Learnings', 'Limits', 'no external write'],
            'docs/WORKTREE-REVIEW-CONVENTIONS.md': ['Ein Funktionsblock', 'specification fidelity', 'quality and safety'],
        }
        for relative, phrases in required.items():
            with self.subTest(path=relative):
                text = (ROOT / relative).read_text()
                for phrase in phrases:
                    self.assertIn(phrase, text)

    def test_v1_root_rules_do_not_require_offline_implementation(self):
        rules = self.rules()
        for required in ['V1', 'Revision', 'kein blindes Retry', 'risikobasiert', 'Statusdocs']:
            self.assertIn(required.lower(), rules.lower())
        for obsolete in ['Ein Issue, ein eigener Branch/Worktree', 'Lokaler Commit vor „gespeichert“', 'gehaltene Deletes vor Versand dauerhaft speichern']:
            self.assertNotIn(obsolete, rules)

    def test_v1_assets_link_short_scope_and_keep_size_bounded(self):
        paths = list((ROOT / '.agents/skills').glob('dsl-*/SKILL.md'))
        paths += list((ROOT / '.github/agents').glob('*.agent.md'))
        for path in paths:
            text = path.read_text()
            with self.subTest(path=path):
                self.assertLessEqual(len(text.splitlines()), 55)
                self.assertTrue('V1-SCOPE.md' in text or 'WORKTREE-REVIEW-CONVENTIONS.md' in text)
        workflow = (ROOT / 'docs/WORKTREE-REVIEW-CONVENTIONS.md').read_text()
        for phrase in ['Ein unabhängiger Reviewer pro Block', 'Statusdocs brauchen kein Review', 'Risikobasiertes TDD', 'Finale Vollsuite', 'Doku-only', 'Unabhängige Reads bündeln']:
            self.assertIn(phrase, workflow)

    def test_v1_template_version_and_missing_markers_fail_closed(self):
        validator = ROOT / 'scripts/validate-agent-assets.py'
        spec = importlib.util.spec_from_file_location('v1_validator', validator)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        for relative, markers in module.V1_TEMPLATE_MARKERS.items():
            original = (ROOT / relative).read_text()
            self.assertIn('<!-- workflow: online-v1 -->', original)
            for marker in [*markers, '<!-- workflow: online-v1 -->']:
                with self.subTest(path=relative, marker=marker), tempfile.TemporaryDirectory() as temporary:
                    root = Path(temporary)
                    for name in module.V1_TEMPLATE_MARKERS:
                        target = root / name
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_text((ROOT / name).read_text())
                    module.validate_templates(root)
                    (root / relative).write_text(original.replace(marker, '', 1))
                    with self.assertRaises(module.ValidationError):
                        module.validate_templates(root)
            for bad_version in ['unknown', 'online-v1 -->\n<!-- workflow: online-v1']:
                with self.subTest(version=bad_version), tempfile.TemporaryDirectory() as temporary:
                    root = Path(temporary)
                    for name in module.V1_TEMPLATE_MARKERS:
                        target = root / name
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_text((ROOT / name).read_text())
                    (root / relative).write_text(original.replace('workflow: online-v1', 'workflow: ' + bad_version, 1))
                    with self.assertRaises(module.ValidationError):
                        module.validate_templates(root)

    def test_sonnet_selection_marks_only_pure_implementation(self):
        path = ROOT / 'scripts' / 'validate-agent-assets.py'
        spec = importlib.util.spec_from_file_location('agent_asset_validator', path)
        self.assertIsNotNone(spec)
        self.assertIsNotNone(spec.loader)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.assertEqual(module.execution_model_requirement('pure-implementation'), 'claude-sonnet')
        for task_kind in ['research', 'architecture-planning', 'product-planning', 'independent-review']:
            with self.subTest(task_kind=task_kind):
                self.assertIsNone(module.execution_model_requirement(task_kind))

        convention = (ROOT / 'docs/WORKTREE-REVIEW-CONVENTIONS.md').read_text()
        issue_template = (ROOT / '.github/ISSUE_TEMPLATE/dsl-work-item.md').read_text()
        handoff = (ROOT / 'docs/handoffs/DSL-007-example.md').read_text()
        for text in [convention, issue_template, handoff]:
            self.assertIn('pure-implementation', text)
            self.assertIn('claude-sonnet', text)
            self.assertIn('orchestrator-selected', text)

    def test_delegation_brief_requires_plan_and_measurable_done_criteria(self):
        convention = (ROOT / 'docs/WORKTREE-REVIEW-CONVENTIONS.md').read_text()
        issue_template = (ROOT / '.github/ISSUE_TEMPLATE/dsl-work-item.md').read_text()
        agents = (ROOT / 'AGENTS.md').read_text()
        handoff = (ROOT / 'docs/handoffs/DSL-007-example.md').read_text()
        self.assertIn('## Delegationsbrief', convention)
        for part in ['**Plan:**', '**Messbare Done-Kriterien:**', '**Stopbedingungen:**', '**Rückgabe:**']:
            with self.subTest(part=part):
                self.assertIn(part, convention)
        self.assertIn('Delegationsbrief vollständig', issue_template)
        self.assertIn('Messbare Done-Kriterien', issue_template)
        self.assertIn('WORKTREE-REVIEW-CONVENTIONS.md#delegationsbrief', agents)
        self.assertNotRegex(agents + convention + issue_template + handoff, r'\b(?:Terra|Sol)\b')


if __name__ == '__main__':
    unittest.main(verbosity=2)
