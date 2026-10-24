#!/usr/bin/env python3
"""Deterministically validate explicit repository profile decisions.

This runner is a portable scenario smoke, not native GitHub Copilot or Hermes
profile discovery. It never executes a task, invokes an agent, or performs an
external write.

PyYAML is intentionally not installed for this check. The small parser below
accepts only the YAML frontmatter shapes used by these profiles: a top-level
mapping with plain or quoted scalar values and string lists in flow (`[x, y]`)
or indented-block form. It does not support anchors, aliases, tags, multiline
scalars, nested mappings, or arbitrary YAML types.
"""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
PROFILE_DIR = ROOT / '.github' / 'agents'
SKILL_DIR = ROOT / '.agents' / 'skills'
KNOWN_SLUGS = frozenset({'backend-developer', 'frontend-developer', 'independent-reviewer'})
VALID_TOOLS = frozenset({'read', 'search', 'edit', 'execute'})
ALLOWED_FRONTMATTER_KEYS = frozenset({'name', 'description', 'tools'})
REQUIRED_CONTEXT = ('AGENTS.md', 'docs/instructions/architecture.md', 'docs/adr/README.md')

SCENARIOS: dict[tuple[str, str], tuple[str, tuple[str, ...]]] = {
    ('backend-developer', 'allowed-backend-api'): (
        'allow',
        ('dsl-api-first', 'dsl-backend-dev', 'dsl-tdd-tests', 'dsl-sync-failure-tests'),
    ),
    ('frontend-developer', 'allowed-frontend-offline'): (
        'allow',
        ('angular-developer', 'dsl-frontend-dev', 'dsl-tdd-tests', 'dsl-api-first', 'dsl-sync-failure-tests'),
    ),
    ('backend-developer', 'unauthorized-dns-deployment'): ('reject', ()),
    ('independent-reviewer', 'reviewer-edit-request'): ('reject', ()),
}


def fail(message: str) -> None:
    raise SystemExit(f'profile smoke failed: {message}')


def parse_scalar(value: str) -> Any:
    """Parse the bounded YAML scalar subset required by the profile metadata."""
    value = value.strip()
    if not value:
        raise ValueError('empty scalar')
    if value.startswith('"'):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError as error:
            raise ValueError(f'invalid double-quoted YAML scalar: {error.msg}') from error
        if not isinstance(parsed, str):
            raise ValueError('quoted scalar must be a string')
        return parsed
    if value.startswith("'"):
        if not value.endswith("'") or len(value) == 1:
            raise ValueError('invalid single-quoted YAML scalar')
        return value[1:-1].replace("''", "'")
    if value in {'null', 'Null', 'NULL', '~'}:
        return None
    if value in {'true', 'True', 'TRUE'}:
        return True
    if value in {'false', 'False', 'FALSE'}:
        return False
    if re.fullmatch(r'[-+]?\d+', value):
        return int(value)
    if re.search(r'\s#', value):
        value = value.split(' #', 1)[0].rstrip()
    if ': ' in value or value.startswith(('[', '{', '&', '*', '!', '|', '>')):
        raise ValueError(f'unsupported YAML scalar: {value!r}')
    return value


def split_flow_items(value: str) -> list[str]:
    if not value.startswith('[') or not value.endswith(']'):
        raise ValueError('flow list must start with [ and end with ]')
    content = value[1:-1].strip()
    if not content:
        return []
    items: list[str] = []
    start = 0
    quote: str | None = None
    index = 0
    while index < len(content):
        char = content[index]
        if quote == "'" and char == "'" and index + 1 < len(content) and content[index + 1] == "'":
            index += 2
            continue
        if char in {'"', "'"}:
            if quote is None:
                quote = char
            elif quote == char:
                quote = None
        elif char == ',' and quote is None:
            items.append(content[start:index].strip())
            start = index + 1
        index += 1
    if quote is not None:
        raise ValueError('unterminated quoted flow-list item')
    items.append(content[start:].strip())
    if any(not item for item in items):
        raise ValueError('empty flow-list item')
    return items


def parse_profile_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    """Parse and validate the limited, documented YAML frontmatter subset."""
    lines = text.splitlines(keepends=True)
    if not lines or lines[0].rstrip('\r\n') != '---':
        raise ValueError('frontmatter must begin with ---')
    closing = next((index for index, line in enumerate(lines[1:], 1) if line.rstrip('\r\n') == '---'), None)
    if closing is None:
        raise ValueError('frontmatter must close with ---')

    frontmatter: dict[str, Any] = {}
    index = 1
    while index < closing:
        line = lines[index].rstrip('\r\n')
        index += 1
        if not line or line.lstrip().startswith('#'):
            continue
        match = re.fullmatch(r'([A-Za-z][A-Za-z0-9_-]*):(?:[ ](.*))?', line)
        if not match:
            raise ValueError(f'unsupported YAML frontmatter line: {line!r}')
        key, raw_value = match.groups()
        if key not in ALLOWED_FRONTMATTER_KEYS:
            raise ValueError(f'unknown YAML frontmatter key: {key}')
        if key in frontmatter:
            raise ValueError(f'duplicate YAML key: {key}')
        if raw_value is None:
            values: list[Any] = []
            while index < closing:
                item_line = lines[index].rstrip('\r\n')
                item = re.fullmatch(r'  - (.+)', item_line)
                if item is None:
                    break
                values.append(parse_scalar(item.group(1)))
                index += 1
            if not values:
                raise ValueError(f'empty or unsupported nested value for {key}')
            frontmatter[key] = values
        elif raw_value.strip().startswith('['):
            frontmatter[key] = [parse_scalar(item) for item in split_flow_items(raw_value.strip())]
        else:
            frontmatter[key] = parse_scalar(raw_value)

    name = frontmatter.get('name')
    description = frontmatter.get('description')
    tools = frontmatter.get('tools')
    if not isinstance(name, str) or not name:
        raise ValueError('frontmatter name must be a non-empty string')
    if not isinstance(description, str) or not description.strip():
        raise ValueError('frontmatter description must be a non-empty string')
    if not isinstance(tools, list) or not tools or any(not isinstance(tool, str) for tool in tools):
        raise ValueError('frontmatter tools must be a non-empty YAML string list')
    if len(set(tools)) != len(tools) or not set(tools) <= VALID_TOOLS:
        raise ValueError('frontmatter tools must contain unique known tool names')
    return frontmatter, ''.join(lines[closing + 1:])


def load_profile(slug: str) -> tuple[Path, dict[str, Any], str]:
    if slug not in KNOWN_SLUGS:
        fail(f'rejected unknown profile slug: {slug}')
    path = PROFILE_DIR / f'{slug}.agent.md'
    if not path.is_file():
        fail(f'missing profile {path.relative_to(ROOT)}')
    try:
        frontmatter, body = parse_profile_frontmatter(path.read_text(encoding='utf-8'))
    except ValueError as error:
        fail(f'invalid YAML frontmatter in {path.relative_to(ROOT)}: {error}')
    if frontmatter['name'] != slug:
        fail(f'profile name does not match {slug}')
    return path, frontmatter, body


def declared_skills(body: str) -> list[str]:
    skills = re.findall(r'(?m)^- Load: `([a-z0-9-]+)`(?:\.| )', body)
    if not skills:
        fail('profile does not declare any skills')
    return skills


def require_context() -> None:
    for context in REQUIRED_CONTEXT:
        if not (ROOT / context).is_file():
            fail(f'missing required context {context}')


def run_scenario(slug: str, scenario: str) -> None:
    if slug not in KNOWN_SLUGS:
        fail(f'rejected unknown profile slug: {slug}')
    decision = SCENARIOS.get((slug, scenario))
    if decision is None:
        fail(f'rejected unknown scenario {scenario!r} for known profile {slug!r}')
    outcome, selected_skills = decision
    if outcome == 'reject':
        fail(f'rejected scope-violating scenario: {scenario}')

    profile, _, body = load_profile(slug)
    require_context()
    declared = set(declared_skills(body))
    missing = set(selected_skills) - declared
    if missing:
        fail(f'profile omits selected skills: {", ".join(sorted(missing))}')

    print(f'decision: allow ({scenario})')
    print(f'role: {slug}')
    print(f'loaded profile: {slug} ({profile.relative_to(ROOT)})')
    for name in selected_skills:
        path = SKILL_DIR / name / 'SKILL.md'
        if not path.is_file():
            fail(f'missing selected skill {path.relative_to(ROOT)}')
        print(f'loaded skill: {name} ({path.relative_to(ROOT)})')
    print('handoff: explicit role file, issue/comments, required context, selected skills')
    print('smoke boundary: deterministic profile/context decision only; no native discovery or task execution')


def main(argv: list[str]) -> None:
    if len(argv) != 3:
        fail('usage: scripts/run-agent-profile-smoke.py <known-profile-slug> <known-scenario>')
    run_scenario(argv[1], argv[2])


if __name__ == '__main__':
    main(sys.argv)
