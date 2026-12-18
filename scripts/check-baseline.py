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

    def test_readme_is_stable_entrypoint_and_delegates_status(self):
        # #348: the README is the English product page; the developer entry
        # point with planning and status links lives in docs/DEVELOPMENT.md.
        readme=(ROOT/'README.md').read_text()
        self.assertIn('docs/DEVELOPMENT.md',readme)
        development=(ROOT/'docs/DEVELOPMENT.md').read_text()
        for required in ['V1-SCOPE.md','IMPLEMENTATION-PLAN.md','WORKTREE-REVIEW-CONVENTIONS.md','archive/README.md','SPECIFICATION.md','AGENT-WORKFLOW.md','development-state.md','Produktgrenzen']:
            self.assertIn(required,development)
        for forbidden in ['Aktuell freigegebener Umfang','Weitere Produktfunktionen und nachfolgende Issues sind noch nicht gestartet','Dies ist eine **Entwicklungsgrundlage**']:
            self.assertNotIn(forbidden,readme)
            self.assertNotIn(forbidden,development)

    def test_v1_mapping_covers_every_historical_package_exactly_once(self):
        mapping=(ROOT/'docs/planning/V1-DSL-MAPPING.md').read_text()
        rows=re.findall(r'^\|\s+(DSL-\d{3})\s+\|\s+(reuse|partial|defer)\s+\|\s+(.+)\|$',mapping,re.M)
        expected={f'DSL-{i:03d}' for i in range(1,49)}
        self.assertEqual(len(rows),len(expected))
        self.assertEqual({row[0] for row in rows},expected)
        self.assertEqual(dict((ident,kind) for ident,kind,_ in rows)['DSL-016'],'defer')
        self.assertIn('kein Statuswechsel',mapping)
        state=(ROOT/'development-state.md').read_text()
        for required in ['Online-V1','DSL-016 pausiert','kein V1-Blocker','Trackeränderungen']:
            self.assertIn(required,state)

    def test_v1_criteria_and_plan_are_bounded_and_linked(self):
        scope=(ROOT/'docs/V1-SCOPE.md').read_text()
        ids=re.findall(r'^\|\s+(V1-AC-\d{2})\s+\|',scope,re.M)
        self.assertEqual(ids,[f'V1-AC-{i:02d}' for i in range(1,10)])
        plan=(ROOT/'docs/IMPLEMENTATION-PLAN.md').read_text()
        self.assertEqual(re.findall(r'^\|\s+(V1-B\d)\s+\|',plan,re.M),[f'V1-B{i}' for i in range(1,5)])
        for relative in ['docs/V1-SCOPE.md','docs/IMPLEMENTATION-PLAN.md','development-state.md']:
            path=ROOT/relative
            self.assertLessEqual(len(path.read_text().splitlines()),65,relative)
            for link in re.findall(r'\[[^\]]+\]\(([^)]+)\)',path.read_text()):
                if '://' not in link and not link.startswith('#'):
                    self.assertTrue((path.parent/link.split('#')[0]).is_file(),(relative,link))
        for required in ['Revision/Precondition','Kein blindes Retry','Serverbestätigung','Undo','Drag','Kontentrennung','HTTPS','Backup','Restore','Galaxy-S25']:
            self.assertIn(required,scope)
        adr=(ROOT/'docs/adr/ADR-17-online-first-v1.md').read_text()
        state=(ROOT/'development-state.md').read_text()
        self.assert_valid_adr_status(adr,state)
        self.assertIn('Supersedes',adr)

    def assert_valid_adr_status(self,adr,state):
        status=re.search(r'\*\*Status:\*\* (Proposed|Accepted)\b',adr)
        self.assertIsNotNone(status,'ADR-17 requires a supported lifecycle status')
        self.assertIn(f'ADR-17 ist **{status.group(1)}**',state)

    def test_adr_status_allows_transition_but_rejects_mismatch(self):
        for status in ['Proposed','Accepted']:
            with self.subTest(status=status):
                self.assert_valid_adr_status(f'**Status:** {status}',f'ADR-17 ist **{status}**')
        for adr,state in [('Accepted','Proposed'),('Proposed','Accepted'),('Unknown','Unknown')]:
            with self.subTest(adr=adr,state=state), self.assertRaises(AssertionError):
                self.assert_valid_adr_status(f'**Status:** {adr}',f'ADR-17 ist **{state}**')

    def test_readme_local_links_exist(self):
        for relative in ['README.md','docs/DEVELOPMENT.md']:
            path=ROOT/relative
            for link in re.findall(r'\[[^\]]*\]\(([^)\s]+)\)',path.read_text()):
                if '://' not in link and not link.startswith('#'):
                    self.assertTrue((path.parent/link.split('#')[0]).is_file(),(relative,link))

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
