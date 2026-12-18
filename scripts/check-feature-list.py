#!/usr/bin/env python3
"""Keep feature-list maintenance active without erasing historical references."""
import json
from pathlib import Path
import re
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
RETIRED = (
    'apps/web/src/app/roadmap.ts',
    'apps/web/src/app/roadmap.html',
    'apps/web/src/app/roadmap.css',
    'apps/web/src/app/roadmap-data.ts',
    'scripts/generate-roadmap.mjs',
    'docs/ROADMAP.md',
)


def active_violations(root: Path) -> list[str]:
    errors = [f'retired artifact: {name}' for name in RETIRED if (root / name).exists()]
    package = root / 'package.json'
    if package.exists():
        scripts = json.loads(package.read_text())['scripts']
        for name, command in scripts.items():
            if re.search(r'roadmap', name + ' ' + command, re.I):
                errors.append(f'retired package command: {name}')
    runtime = root / 'apps/web/src'
    for path in runtime.rglob('*'):
        if path.suffix not in {'.ts', '.html', '.css'} or '.spec.' in path.name:
            continue
        if re.search(r'roadmap', path.read_text(), re.I):
            errors.append(f'retired runtime wiring: {path.relative_to(root)}')
    # Active entrypoints must not point at removed modules/generation commands.
    # ADRs, archives and baseline sources deliberately remain outside this scan.
    active = [root / name for name in ('README.md', 'docs/DEVELOPMENT.md', 'AGENTS.md', 'docs/IMPLEMENTATION-PLAN.md', 'apps/web/README.md')]
    for directory in ('.agents/skills', '.github/agents', '.github/workflows'):
        active.extend((root / directory).rglob('*.md'))
        active.extend((root / directory).rglob('*.yaml'))
        active.extend((root / directory).rglob('*.yml'))
    retired_reference = re.compile(r'roadmap-data\.ts|generate-roadmap\.mjs|(?:docs/|\(|\.\./)ROADMAP\.md|check:roadmap')
    for path in active:
        if path.is_file() and retired_reference.search(path.read_text()):
            errors.append(f'retired active reference: {path.relative_to(root)}')
    return errors


class FeatureListPolicyTests(unittest.TestCase):
    def test_no_retired_active_artifacts_or_commands(self):
        self.assertEqual(active_violations(ROOT), [])

    def test_policy_and_development_entrypoints_require_transition_updates(self):
        policy = (ROOT / 'docs/FEATURE-LIST.md').read_text()
        for marker in ('stream-c8497a5b-05b6-4461-9f5d-126d3c0722d7', 'Nils',
                       'Fertige Features', 'Laufende Entwicklung', 'Geplante Features',
                       'neuer Anforderung', 'Arbeitsbeginn', 'Integration', 'Abnahme',
                       'stündlich', 'zurücklesen', 'blockiert', 'kein blindes Retry',
                       'Telefonabnahme offen', 'pausiert'):
            self.assertIn(marker, policy)
        paths = ['docs/DEVELOPMENT.md', 'AGENTS.md', 'docs/IMPLEMENTATION-PLAN.md']
        paths += [str(path.relative_to(ROOT)) for path in (ROOT / '.github/agents').glob('*.md')]
        paths += [f'.agents/skills/{name}/SKILL.md' for name in
                  ('dsl-frontend-dev', 'dsl-backend-dev', 'dsl-tdd-tests', 'dsl-independent-review', 'dsl-release-safety')]
        for name in paths:
            with self.subTest(path=name):
                self.assertIn('FEATURE-LIST.md', (ROOT / name).read_text())
        scripts = json.loads((ROOT / 'package.json').read_text())['scripts']
        self.assertIn('npm run check:feature-list', scripts['check:baseline'])

    def test_reintroduced_runtime_data_or_generator_is_rejected(self):
        for name in RETIRED:
            with self.subTest(path=name), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                path = root / name
                path.parent.mkdir(parents=True)
                path.write_text('resurrected')
                self.assertTrue(active_violations(root))

    def test_renamed_runtime_wiring_and_ci_commands_are_rejected(self):
        for name, text in (
            ('apps/web/src/app/surprise.ts', "import { Roadmap } from './legacy';"),
            ('package.json', json.dumps({'scripts': {'check': 'node scripts/generate-roadmap.mjs --check'}})),
            ('.github/workflows/check.yml', 'run: npm run check:roadmap'),
            ('AGENTS.md', 'Run scripts/generate-roadmap.mjs'),
        ):
            with self.subTest(path=name), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text)
                self.assertTrue(active_violations(root))

    def test_historical_references_and_regression_assertions_are_allowed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ('docs/archive/old.md', 'docs/adr/ADR-old.md', 'apps/web/src/app/surprise.spec.ts'):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('Historical roadmap-data.ts / docs/ROADMAP.md; no app-roadmap')
            self.assertEqual(active_violations(root), [])


if __name__ == '__main__':
    unittest.main(verbosity=2)
