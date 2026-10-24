#!/usr/bin/env python3
"""Check the immutable planning baseline and the repository entry points."""
import hashlib
import json
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]

class BaselineTests(unittest.TestCase):
    def test_baseline_hashes_match_approved_manifest(self):
        manifest=json.loads((ROOT/'docs/planning/work-items.json').read_text())
        for name,expected in manifest['baseline'].items():
            with self.subTest(file=name):
                self.assertEqual(hashlib.sha256((ROOT/'docs'/name).read_bytes()).hexdigest(),expected['sha256'])

    def test_readme_explains_scope_and_baseline(self):
        readme=(ROOT/'README.md').read_text()
        for required in ['DSL-001','DSL-008','SPECIFICATION.md','AGENT-WORKFLOW.md','Kein Deployment']:
            self.assertIn(required,readme)

    def test_readme_local_links_exist(self):
        for link in re.findall(r'\[[^\]]+\]\(([^)]+)\)',(ROOT/'README.md').read_text()):
            if '://' not in link and not link.startswith('#'):
                self.assertTrue((ROOT/link.split('#')[0]).is_file(),link)

    def test_exact_acceptance_ids_and_acyclic_backlog(self):
        spec=(ROOT/'docs/SPECIFICATION.md').read_text()
        self.assertEqual(set(re.findall(r'^### (AC-\d{2})',spec,re.M)),{f'AC-{i:02d}' for i in range(1,43)})
        tasks=json.loads((ROOT/'docs/planning/work-items.json').read_text())['tasks']
        byid={x['id']:x for x in tasks}; visiting=set();done=set()
        def visit(ident):
            self.assertNotIn(ident,visiting)
            if ident in done:return
            visiting.add(ident)
            for dep in byid[ident]['dependencies']:visit(dep)
            visiting.remove(ident);done.add(ident)
        for ident in byid:visit(ident)

    def test_secret_and_generated_exclusions(self):
        ignore=(ROOT/'.gitignore').read_text()
        for item in ['node_modules/','.env','dist/','docs/planning/*-readback.json']:
            self.assertIn(item,ignore)

if __name__=='__main__':unittest.main(verbosity=2)
