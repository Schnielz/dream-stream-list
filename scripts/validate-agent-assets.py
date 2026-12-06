#!/usr/bin/env python3
"""Validate repository-owned agent profiles, skills, links, and handoffs."""
from __future__ import annotations

import argparse
import html
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

PROFILE_HEADINGS = ('## Persona', '## Scope', '## Skills and required context', '## Hermes handoff', '## Handoff')
LOCAL_SKILL_HEADING_SETS = (
    ('## Wann verwenden', '## Ablauf', '## Pitfalls', '## Verifikation'),
    ('## When to Use', '## Procedure', '## Pitfalls', '## Verification'),
)
REQUIRED_ROOT_FILES = ('AGENTS.md', 'docs/instructions/architecture.md', 'docs/adr/README.md')
REQUIRED_TEMPLATE_SECTIONS = {
    '.github/ISSUE_TEMPLATE/dsl-work-item.md': (
        '## Goal and non-goals',
        '## Definition of Ready',
        '## Acceptance criteria and verification',
        '## Definition of Done',
    ),
    '.github/PULL_REQUEST_TEMPLATE.md': (
        '## Scope',
        '## Evidence',
        '## Definition of Done',
        '## Independent review',
        '## Handoff and integration',
    ),
}
LEGACY_TEMPLATE_MARKERS = {
    '.github/ISSUE_TEMPLATE/dsl-work-item.md': (
        '- [ ] Worktree convention is feasible: one issue, one branch/worktree, one implementer.',
        '- [ ] Two-stage independent review recorded: specification fidelity, then quality and safety.',
    ),
    '.github/PULL_REQUEST_TEMPLATE.md': (
        '- [ ] Definition of Ready was satisfied before implementation.',
        '- [ ] Stage 1 — specification fidelity: `pass` / `request_changes`',
        '- [ ] Stage 2 — quality and safety: `pass` / `request_changes`',
        '- Worktree/branch:',
    ),
}
V1_TEMPLATE_MARKERS = {
    '.github/ISSUE_TEMPLATE/dsl-work-item.md': (
        '- [ ] Ein vertikaler Block, ein Branch/Worktree, ein Implementierer.',
        '- [ ] Ein unabhängiges Review für den Block; reine Statusdocs ausgenommen.',
    ),
    '.github/PULL_REQUEST_TEMPLATE.md': (
        '- [ ] Taskbrief, Freigaben und Kriterien erfüllt; keine zusätzlichen Rechte/Deployment-/Truständerungen.',
        '- [ ] Ein unabhängiger Reviewer prüft Scope und Qualität/Sicherheit; `pass` / `request_changes`.',
        '- Worktree/branch:',
    ),
}


REQUIRED_PROFILE_NAMES = frozenset({
    'backend-developer',
    'frontend-developer',
    'independent-reviewer',
})
MODEL_SELECTION = {
    'pure-implementation': 'claude-sonnet',
    'research': 'orchestrator-selected',
    'architecture-planning': 'orchestrator-selected',
    'product-planning': 'orchestrator-selected',
    'independent-review': 'orchestrator-selected',
}
STATUS_PATTERN = re.compile(
    r'DSL-\d+|(?<!\w)#\d+\b|'
    r'\b(?:current\s+)?(?:status|progress)\s*:|'
    r'\b(?:aktueller?\s+)?(?:status|fortschritt)\s*:',
    re.I,
)


class ValidationError(Exception):
    pass


def validated_asset_path(root: Path, path: Path) -> Path:
    """Resolve an asset and reject targets outside its validation root."""
    resolved = path.resolve()
    try:
        resolved.relative_to(root)
    except ValueError:
        raise ValidationError(
            f'validated asset resolves outside validation root: {path}'
        ) from None
    return resolved


def execution_model_requirement(task_kind: str) -> str | None:
    """Return the mandatory execution model only for bounded implementation."""
    return 'claude-sonnet' if task_kind == 'pure-implementation' else None


def require_file(root: Path, relative: str) -> Path:
    path = validated_asset_path(root, root / relative)
    if not path.is_file():
        raise ValidationError(f'missing required file {relative}')
    return path


def scalar(value: str, path: Path, key: str) -> str:
    value = value.strip()
    if not value or value.startswith(('[', '{')) or value.endswith((']', '}')):
        raise ValidationError(f'{path}: {key} must be a scalar string')
    if value[0:1] in {'"', "'"}:
        if len(value) < 2 or value[-1] != value[0]:
            raise ValidationError(f'{path}: {key} has an unterminated quoted scalar')
        value = value[1:-1]
    return value


def scalar_list(value: str, path: Path, key: str) -> list[str]:
    value = value.strip()
    if not (value.startswith('[') and value.endswith(']')):
        raise ValidationError(f'{path}: {key} must be a YAML list of scalar strings')
    index = 1
    items: list[str] = []
    expecting_item = True
    while True:
        while index < len(value) - 1 and value[index].isspace():
            index += 1
        if index == len(value) - 1:
            if expecting_item and items:
                raise ValidationError(f'{path}: {key} must be a YAML list of scalar strings')
            return items
        quote = value[index:index + 1]
        if quote not in {'"', "'"}:
            raise ValidationError(f'{path}: {key} must be a YAML list of scalar strings')
        index += 1
        item: list[str] = []
        while index < len(value) - 1:
            character = value[index]
            if character == quote:
                if quote == "'" and value[index + 1:index + 2] == "'":
                    item.append("'")
                    index += 2
                    continue
                index += 1
                break
            if quote == '"' and character == '\\':
                escaped = value[index + 1:index + 2]
                if escaped not in {'"', '\\', 'n', 'r', 't'}:
                    raise ValidationError(f'{path}: {key} must be a YAML list of scalar strings')
                item.append({'n': '\n', 'r': '\r', 't': '\t'}.get(escaped, escaped))
                index += 2
                continue
            item.append(character)
            index += 1
        else:
            raise ValidationError(f'{path}: {key} must be a YAML list of scalar strings')
        while index < len(value) - 1 and value[index].isspace():
            index += 1
        expecting_item = False
        if index == len(value) - 1:
            items.append(''.join(item))
            return items
        if value[index] != ',':
            raise ValidationError(f'{path}: {key} must be a YAML list of scalar strings')
        items.append(''.join(item))
        index += 1
        expecting_item = True


def frontmatter(text: str, path: Path, allowed: frozenset[str]) -> tuple[dict[str, object], str]:
    if not text.startswith('---\n'):
        raise ValidationError(f'{path}: frontmatter must start at byte zero')
    raw, separator, body = text[4:].partition('\n---\n')
    if not separator:
        raise ValidationError(f'{path}: frontmatter must close before body')
    data: dict[str, object] = {}
    lines = raw.splitlines()
    index = 0
    while index < len(lines):
        line = lines[index]
        index += 1
        if not line or line.lstrip().startswith('#'):
            continue
        match = re.fullmatch(r'([A-Za-z][A-Za-z0-9_-]*):(?:\s+(.*))?', line)
        if not match:
            raise ValidationError(f'{path}: unsupported YAML frontmatter syntax')
        key, value = match.groups()
        if key not in allowed:
            raise ValidationError(f'{path}: unknown YAML frontmatter key: {key}')
        if key in data:
            raise ValidationError(f'{path}: duplicate YAML frontmatter key: {key}')
        if key == 'tools':
            data[key] = scalar_list(value or '', path, key)
            continue
        if key == 'metadata':
            metadata: dict[str, str] = {}
            while index < len(lines) and lines[index].startswith('  '):
                nested = lines[index]
                index += 1
                nested_match = re.fullmatch(r'  (author|version):\s*(.+)', nested)
                if not nested_match:
                    raise ValidationError(f'{path}: metadata must contain only scalar author and version values')
                nested_key, nested_value = nested_match.groups()
                if nested_key in metadata:
                    raise ValidationError(f'{path}: duplicate metadata key: {nested_key}')
                metadata[nested_key] = scalar(nested_value, path, f'metadata.{nested_key}')
            if not metadata:
                raise ValidationError(f'{path}: metadata must not be empty')
            data[key] = metadata
            continue
        if value is None:
            raise ValidationError(f'{path}: {key} must be a scalar string')
        data[key] = scalar(value, path, key)
    if not isinstance(data.get('name'), str) or not isinstance(data.get('description'), str):
        raise ValidationError(f'{path}: frontmatter requires name and description')
    if not body.strip():
        raise ValidationError(f'{path}: body is empty')
    return data, body


def resolve_markdown_links(path: Path, root: Path) -> None:
    path = validated_asset_path(root, path)
    text = path.read_text(encoding='utf-8')
    targets = re.findall(r'\[[^]]+\]\(([^)]+)\)', text)
    targets.extend(re.findall(r'(?m)^\s*\[[^]]+\]:\s*(\S+)', text))
    targets.extend(
        next((target for target in match if target), '')
        for match in re.findall(
            r'(?i)\b(?:href|src)\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'=<>`]+))',
            text,
        )
    )
    srcsets = re.findall(
        r'(?i)\bsrcset\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'=<>`]+))',
        text,
    )
    for match in srcsets:
        srcset = next((target for target in match if target), '')
        targets.extend(candidate.strip().split(None, 1)[0] for candidate in srcset.split(',') if candidate.strip())
    targets.extend(re.findall(r'<((?:[A-Za-z][A-Za-z0-9+.-]*:)[^>\s]*)>', text))
    targets.extend(re.findall(r'(?<![A-Za-z0-9+.-])((?:file:|[A-Za-z][A-Za-z0-9+.-]*://)[^\s<>"\'`()\[\]{}]+)', text))
    for target in targets:
        target = html.unescape(target).strip()
        if target.startswith('<') and target.endswith('>'):
            target = target[1:-1].strip()
        target = target.split(None, 1)[0] if target else target
        parsed = urlsplit(target)
        if parsed.scheme.lower() == 'file':
            raise ValidationError(
                f'{path.relative_to(root)}: absolute local reference is not allowed: {target}'
            )
        if not target or target.startswith('#') or parsed.scheme.lower() in {'https', 'mailto'}:
            continue
        if re.match(r'^[a-zA-Z]:[\\/]', target):
            raise ValidationError(
                f'{path.relative_to(root)}: absolute local reference is not allowed: {target}'
            )
        if parsed.scheme:
            raise ValidationError(f'{path.relative_to(root)}: unsupported reference scheme: {target}')
        local_path = unquote(parsed.path)
        if Path(local_path).is_absolute():
            raise ValidationError(
                f'{path.relative_to(root)}: absolute local reference is not allowed: {target}'
            )
        resolved = (path.parent / local_path).resolve()
        try:
            resolved.relative_to(root)
        except ValueError:
            raise ValidationError(
                f'{path.relative_to(root)}: reference outside validation root is not allowed: {target}'
            ) from None
        if not resolved.is_file():
            raise ValidationError(f'{path.relative_to(root)}: broken relative reference {target}')


def validate_root(root: Path) -> None:
    rules_path = require_file(root, 'AGENTS.md')
    for relative in REQUIRED_ROOT_FILES[1:]:
        require_file(root, relative)
    agents = rules_path.read_text(encoding='utf-8')
    if 'docs/instructions/architecture.md' not in agents:
        raise ValidationError('AGENTS.md must reference docs/instructions/architecture.md')
    if 'docs/adr/README.md' not in agents:
        raise ValidationError('AGENTS.md must reference docs/adr/README.md')
    if STATUS_PATTERN.search(agents):
        raise ValidationError('AGENTS.md must not contain status or task details')
    resolve_markdown_links(rules_path, root)
    for relative in REQUIRED_ROOT_FILES[1:]:
        resolve_markdown_links(root / relative, root)


def declared_skills(body: str) -> list[str]:
    return re.findall(r'(?m)^- Load: `([a-z0-9-]+)`(?:\.|\s)', body)


def validate_profiles(root: Path) -> None:
    profiles = validated_asset_path(root, root / '.github' / 'agents')
    if not profiles.is_dir():
        raise ValidationError('missing required profile directory .github/agents')
    paths = sorted(validated_asset_path(root, path) for path in profiles.glob('*.agent.md'))
    names = {path.name.removesuffix('.agent.md') for path in paths}
    if names != REQUIRED_PROFILE_NAMES:
        raise ValidationError(
            'profile directory must contain exactly: '
            + ', '.join(sorted(REQUIRED_PROFILE_NAMES))
        )
    for path in paths:
        data, body = frontmatter(path.read_text(encoding='utf-8'), path, frozenset({'name', 'description', 'tools'}))
        slug = path.name.removesuffix('.agent.md')
        if data['name'] != slug or not re.fullmatch(r'[a-z][a-z0-9-]*', data['name']):
            raise ValidationError(f'{path.relative_to(root)}: profile name must match its filename')
        if not isinstance(data.get('tools'), list) or not data['tools']:
            raise ValidationError(f'{path.relative_to(root)}: profile frontmatter requires tools')
        for heading in PROFILE_HEADINGS:
            if heading not in body:
                raise ValidationError(f'{path.relative_to(root)}: missing required section {heading}')
        for context in REQUIRED_ROOT_FILES:
            if context not in body:
                raise ValidationError(f'{path.relative_to(root)}: missing required context reference {context}')
        skills = declared_skills(body)
        if not skills:
            raise ValidationError(f'{path.relative_to(root)}: profile declares no skills')
        for name in skills:
            skill_path = validated_asset_path(root, root / '.agents' / 'skills' / name / 'SKILL.md')
            if not skill_path.is_file():
                raise ValidationError(f'{path.relative_to(root)}: missing declared skill {name}')
        resolve_markdown_links(path, root)


def validate_templates(root: Path) -> None:
    github = validated_asset_path(root, root / '.github')
    paths = [require_file(root, relative) for relative in REQUIRED_TEMPLATE_SECTIONS]
    issue_templates = validated_asset_path(root, github / 'ISSUE_TEMPLATE')
    if issue_templates.is_dir():
        paths.extend(issue_templates.rglob('*.md'))
    pull_request_templates = validated_asset_path(root, github / 'PULL_REQUEST_TEMPLATE')
    if pull_request_templates.is_dir():
        paths.extend(pull_request_templates.rglob('*.md'))
    for path in sorted(set(path for path in paths if path.is_file())):
        path = validated_asset_path(root, path)
        relative = str(path.relative_to(root))
        text = path.read_text(encoding='utf-8')
        for heading in REQUIRED_TEMPLATE_SECTIONS.get(relative, ()):
            if heading not in text:
                raise ValidationError(f'{relative}: missing required section {heading}')
        # Unversioned templates are retained only for historical fixture compatibility.
        # Active repository templates are required to declare online-v1 by rule tests.
        versions = re.findall(r'<!-- workflow: (.*?) -->', text)
        if versions and versions != ['online-v1']:
            raise ValidationError(f'{relative}: unsupported or duplicate workflow version')
        markers = V1_TEMPLATE_MARKERS if versions else LEGACY_TEMPLATE_MARKERS
        for marker in markers.get(relative, ()):
            if marker not in text:
                raise ValidationError(f'{relative}: missing required marker {marker}')
        resolve_markdown_links(path, root)


def is_official_angular_skill(path: Path, root: Path) -> bool:
    if path.parent.name not in {'angular-developer', 'angular-new-app'}:
        return False
    path = validated_asset_path(root, path)
    text = path.read_text(encoding='utf-8')
    provenance = validated_asset_path(
        root, root / '.agents' / 'upstream' / 'angular-skills' / 'PROVENANCE.md'
    )
    return provenance.is_file() and 'license: MIT' in text and re.search(r'(?m)^metadata:\n  author:', text) is not None


def validate_skills(root: Path) -> None:
    skills = validated_asset_path(root, root / '.agents' / 'skills')
    if not skills.is_dir():
        return
    for path in sorted(validated_asset_path(root, path) for path in skills.glob('*/SKILL.md')):
        text = path.read_text(encoding='utf-8')
        allowed = frozenset({'name', 'description', 'license', 'compatibility', 'metadata'}) if is_official_angular_skill(path, root) else frozenset({'name', 'description'})
        data, body = frontmatter(text, path, allowed)
        name = path.parent.name
        if data['name'] != name or not re.fullmatch(r'[a-z][a-z0-9-]*', name):
            raise ValidationError(f'{path.relative_to(root)}: skill name must match its directory')
        if not is_official_angular_skill(path, root):
            if len(data['description']) > 60 or not data['description'].endswith('.'):
                raise ValidationError(f'{path.relative_to(root)}: local skill description must be <= 60 characters and end with a period')
            if not any(all(heading in body for heading in headings) for headings in LOCAL_SKILL_HEADING_SETS):
                raise ValidationError(f'{path.relative_to(root)}: local skill lacks mandatory sections')
        resolve_markdown_links(path, root)


def validate_handoffs(root: Path) -> None:
    handoffs = validated_asset_path(root, root / 'docs' / 'handoffs')
    if not handoffs.is_dir():
        return
    for path in sorted(validated_asset_path(root, path) for path in handoffs.glob('*.md')):
        text = path.read_text(encoding='utf-8')
        executed = bool(re.search(r'(?i)\bexecution record\b|\bactual (?:handoff|execution)\b', text))
        if 'learning' not in text.lower():
            raise ValidationError(f'{path.relative_to(root)}: handoff must include a Learnings check')
        if not re.search(r'(?i)diffscope|diff scope', text):
            raise ValidationError(f'{path.relative_to(root)}: handoff must include diff scope')
        if not re.search(r'(?i)limits|grenzen', text):
            raise ValidationError(f'{path.relative_to(root)}: handoff must include limits')
        if executed:
            required = (
                ('issue / acceptance criteria', r'(?i)issue\s*/\s*acceptance criteria|acceptance criteria|\bACs?\b'),
                ('authorization or approval', r'(?i)authorization|authori[sz]ed|approval|freigabe'),
                ('actual command evidence', r'(?i)actual command|tatsächlicher befehl|`(?:npm|python3|pytest|git)\b'),
            )
            for label, pattern in required:
                if not re.search(pattern, text):
                    raise ValidationError(f'{path.relative_to(root)}: executed handoff must include {label}')
            if re.search(r'(?i)\b(?:RED|GREEN|CI)\b', text) and not re.search(r'(?i)exit\s*(?:code)?\s*[=:]?\s*[0-9]|observed (?:failure|result)', text):
                raise ValidationError(f'{path.relative_to(root)}: RED/GREEN/CI evidence must include an observed verdict')
        resolve_markdown_links(path, root)


def validate_model_selection(root: Path) -> None:
    convention = validated_asset_path(root, root / 'docs' / 'WORKTREE-REVIEW-CONVENTIONS.md')
    if not convention.is_file():
        if (root / 'package.json').is_file():
            raise ValidationError('missing model-selection asset docs/WORKTREE-REVIEW-CONVENTIONS.md')
        return
    paths = (
        convention,
        root / '.github' / 'ISSUE_TEMPLATE' / 'dsl-work-item.md',
        root / 'docs' / 'handoffs' / 'DSL-007-example.md',
    )
    for path in paths:
        path = validated_asset_path(root, path)
        if not path.is_file():
            raise ValidationError(f'missing model-selection asset {path.relative_to(root)}')
        text = path.read_text(encoding='utf-8')
        validate_model_selection_rules(text, path, root)


def validate_model_selection_rules(text: str, path: Path, root: Path) -> None:
    """Require unambiguous per-task model assignments in each policy asset."""
    assignments: dict[str, set[str]] = {task: set() for task in MODEL_SELECTION}
    normalized = text.lower().replace('→', ' uses ').replace('->', ' uses ')
    task_patterns = {
        'pure-implementation': r'pure-implementation',
        'research': r'research',
        'architecture-planning': r'architecture(?:[ /-]+product)?[ /-]+planning',
        'product-planning': r'\bproduct[ /-]+planning',
        'independent-review': r'independent[ /-]+review',
    }
    model_pattern = r'(claude-sonnet|orchestrator-selected)'
    def mentioned_task(pattern: str, value: str) -> bool:
        return any(not re.search(r'\bno\s+$', value[:match.start()]) for match in re.finditer(pattern, value))

    for clause in re.split(r'[;\n.]+', normalized):
        models = set(re.findall(model_pattern, clause))
        first_model = re.search(model_pattern, clause)
        if first_model:
            subject = clause[:first_model.start()]
            for task, pattern in task_patterns.items():
                if mentioned_task(pattern, subject):
                    assignments[task].update(models)
        for task, pattern in task_patterns.items():
            for match in re.finditer(pattern, clause):
                if re.search(r'\bno\s+$', clause[:match.start()]):
                    continue
                before = clause[:match.start()]
                after = clause[match.end():]
                preceding = list(re.finditer(model_pattern, before))
                following = re.match(r'(?:\s+with no [^,;.]*)?\s+(?:uses?|must be (?:used|marked)|is)\s+`?'+ model_pattern + r'`?', after)
                if following:
                    assignments[task].add(following.group(1))
                elif preceding and re.search(r'(?:for|für|used for|marked for)\s*$', before[preceding[-1].end():]):
                    assignments[task].add(preceding[-1].group(1))

    for task, expected_model in MODEL_SELECTION.items():
        if assignments[task] != {expected_model}:
            raise ValidationError(
                f'{path.relative_to(root)}: invalid model-selection rule for {task}; '
                f'expected only {expected_model}'
            )


def validate(root: Path) -> None:
    root = root.resolve()
    validate_root(root)
    validate_profiles(root)
    validate_templates(root)
    validate_skills(root)
    validate_handoffs(root)
    validate_model_selection(root)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    try:
        validate(args.root.resolve())
    except ValidationError as error:
        print(f'agent asset validation failed: {error}', file=sys.stderr)
        return 1
    print('agent asset validation passed')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
