// Generates docs/ROADMAP.md from the single roadmap source
// apps/web/src/app/roadmap-data.ts (Node strips the TypeScript types).
// Usage: node scripts/generate-roadmap.mjs [--check]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stderr, stdout } from 'node:process';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const target = fileURLToPath(new URL('docs/ROADMAP.md', root));
const { roadmapSnapshot, phaseLabels, statusLabels } = await import(
  new URL('apps/web/src/app/roadmap-data.ts', root).href
);
const repository = 'https://github.com/Schnielz/dream-stream-list';

/** Table cells must not break the Markdown row. */
const cell = (text) =>
  text.replaceAll('\\', '\\\\').replaceAll('|', '\\|').replaceAll('\n', ' ');

function source(feature) {
  if (feature.issue)
    return `[#${feature.issue}](${repository}/issues/${feature.issue})`;
  return feature.reference ? cell(feature.reference) : '–';
}

export function renderRoadmap() {
  const lines = [
    '# Feature-Roadmap und Entwicklungsstand',
    '',
    '<!-- Generiert aus apps/web/src/app/roadmap-data.ts mit `node scripts/generate-roadmap.mjs`. Nicht von Hand bearbeiten. -->',
    '',
    `**Stand:** ${roadmapSnapshot.asOf} · ${roadmapSnapshot.note}.`,
    '',
    '**Einzige Quelle:** [`roadmap-data.ts`](../apps/web/src/app/roadmap-data.ts). Die Ansicht in der App und dieses Dokument werden daraus erzeugt; `npm run check:baseline` meldet Abweichungen. Aktuelle Reihenfolge: [Entwicklungsstand](../development-state.md). Ein geschlossenes Issue allein ist kein Funktionsnachweis.',
    '',
    `**Status:** ${Object.values(statusLabels).join(' · ')}.`,
    '',
  ];
  for (const epic of roadmapSnapshot.epics) {
    lines.push(
      `## Epic ${epic.id} · ${epic.title}`,
      '',
      `_${phaseLabels[epic.phase]} · ${statusLabels[epic.status]}_ — ${epic.description}`,
      '',
      '| Feature | Stand | Beleg/Grenze | Quelle |',
      '| --- | --- | --- | --- |',
    );
    for (const feature of epic.features) {
      lines.push(
        `| ${cell(feature.name)} | ${statusLabels[feature.status]} | ${cell(feature.detail)} | ${source(feature)} |`,
      );
    }
    lines.push('');
  }
  lines.push(
    '## Pflege',
    '',
    'Der wöchentliche Hermes-Job „Dream Stream – Roadmap-Snapshot prüfen“ vergleicht `roadmap-data.ts` mit `main`, Issues, PR-/CI-Ergebnissen und Geräte-/Betriebsnachweisen. Begründete Änderungen nur in `roadmap-data.ts`, danach `node scripts/generate-roadmap.mjs` ausführen und beides gemeinsam als PR einreichen. Ohne belastbaren Beleg bleibt der Status stehen.',
    '',
  );
  return lines.join('\n');
}

const rendered = renderRoadmap();
if (process.argv.includes('--check')) {
  if (!existsSync(target) || readFileSync(target, 'utf8') !== rendered) {
    stderr.write(
      'docs/ROADMAP.md is out of date; run `node scripts/generate-roadmap.mjs`.\n',
    );
    process.exit(1);
  }
  stdout.write('roadmap in sync\n');
} else {
  writeFileSync(target, rendered);
}
