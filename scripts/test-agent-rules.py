#!/usr/bin/env python3
"""Structural policy tests; not evidence of automatic runner discovery."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]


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


if __name__ == '__main__':
    unittest.main(verbosity=2)
