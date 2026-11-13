// Single roadmap source, not a GitHub API client. docs/ROADMAP.md is generated
// from this file: run `node scripts/generate-roadmap.mjs` after every change.
export type RoadmapPhase = 'v1' | 'mvp' | 'full' | 'later';
export type RoadmapStatus =
  'delivered' | 'active' | 'evidence' | 'planned' | 'paused';

export interface RoadmapFeature {
  readonly name: string;
  readonly detail: string;
  readonly status: RoadmapStatus;
  readonly issue?: number;
  readonly reference?: string;
}

export interface RoadmapEpic {
  readonly id: string;
  readonly phase: RoadmapPhase;
  readonly title: string;
  readonly description: string;
  readonly status: RoadmapStatus;
  readonly features: readonly RoadmapFeature[];
}

export const roadmapSnapshot: Readonly<{
  asOf: string;
  note: string;
  epics: readonly RoadmapEpic[];
}> = {
  asOf: '13.11.2026',
  note: 'Versionierte Momentaufnahme · kein Live-Status und keine Terminzusage',
  epics: [
    {
      id: '01',
      phase: 'v1',
      title: 'Privat nutzbare Online-Liste',
      description:
        'Online-V1 am 31.10.2026 angenommen. Offene Geräte- und Betriebsnachweise bleiben sichtbar.',
      status: 'evidence',
      features: [
        {
          name: 'Konto & private Liste',
          detail: 'Registrierung, Anmeldung und kontogebundene Ansicht (B1).',
          status: 'delivered',
          issue: 1,
        },
        {
          name: 'Einträge & Online-Undo',
          detail:
            'Anlegen, Bearbeiten, Checkbox, Löschen und fünf Sekunden Undo (B2).',
          status: 'delivered',
          issue: 1,
        },
        {
          name: 'Bedienung & Suche',
          detail:
            'Auswahl, Drag, Treffer, Details und Fokus/Scroll (B3); Geräte-Smoke separat.',
          status: 'delivered',
          reference: 'V1-B3',
        },
        {
          name: 'Privates Release',
          detail:
            'V1 angenommen; Neustartpersistenz, isolierter Restore und vollständiger Zieltelefon-Smoke nicht durch CI belegt.',
          status: 'evidence',
          reference: 'V1-B4',
        },
      ],
    },
    {
      id: '02',
      phase: 'mvp',
      title: 'Mehr Streams & visuelles Finish',
      description:
        'Ergänzendes MVP. UI kann parallel zu S1 laufen; Streamauswahl folgt nach S1.',
      status: 'active',
      features: [
        {
          name: 'Oberfläche abrunden',
          detail:
            'Restliste (PR #146), Überschriften und Profil-Initialen wie Mock V3 (PR #148); von Nils am 09.11.2026 auf dem Telefon abgenommen.',
          status: 'delivered',
          issue: 107,
        },
        {
          name: 'Private Streams verwalten',
          detail:
            'Anlegen, Umbenennen und bestätigtes Löschen in API (PR #135) und Oberfläche (PR #144); von Nils am 09.11.2026 auf dem Telefon über Tailscale abgenommen.',
          status: 'delivered',
          issue: 119,
        },
        {
          name: 'Zwischen Streams wechseln',
          detail:
            'Durchsuchbare Streamliste mit Zurück statt Picker (PR #149); Wechsel bei Entwurf, laufender oder ungeklärter Speicherung gesperrt (PR #144, #145). Von Nils am 09.11.2026 auf dem Telefon abgenommen.',
          status: 'delivered',
          issue: 138,
        },
        {
          name: 'Ergänzendes MVP abnehmen',
          detail:
            'S1, S2 und UI zusammen prüfen; V1-Annahme nicht rückwirkend öffnen.',
          status: 'planned',
          issue: 1,
        },
      ],
    },
    {
      id: '03',
      phase: 'full',
      title: 'Konto & Betrieb absichern',
      description:
        'Sichere Wiederherstellung und überprüfbarer Betrieb statt nur grüner CI.',
      status: 'evidence',
      features: [
        {
          name: 'Auth-Recovery untersuchen',
          detail:
            'Hängende Sitzungsanfragen sind offen; Warnung allein ist kein sicherer Fix.',
          status: 'active',
          issue: 104,
        },
        {
          name: 'Backup & isolierter Restore',
          detail:
            'Nächtliches NAS-Backup läuft seit 12.11. auf dem Pi; Neustartpersistenz am 9.11. bestätigt. Isolierter Restore-Test offen.',
          status: 'evidence',
          issue: 45,
        },
        {
          name: 'Administrativer Passwortreset',
          detail: 'DSL-016 bleibt ausdrücklich pausiert.',
          status: 'paused',
          issue: 17,
        },
      ],
    },
    {
      id: '04',
      phase: 'mvp',
      title: 'Unterwegs nutzen: VPN, dann minimales Offline',
      description:
        'Entscheidung 07.11.2026 (ADR-23): zuerst VPN, danach kleine Offline-Hilfe; volle Sync-Engine nur bei Bedarf.',
      status: 'active',
      features: [
        {
          name: 'VPN-Zugang',
          detail:
            'Tailscale auf Pi und Telefon eingerichtet (08.11.2026, von Nils bestätigt); kein öffentlicher Zugang.',
          status: 'delivered',
          issue: 136,
        },
        {
          name: 'Minimales Offline',
          detail:
            'ADR-24 entschieden (10.11.2026). Phase 1 (installierbare App, Lesecache, PR #157) integriert und von Nils am 10.11.2026 auf dem Telefon bestätigt; Phase 2 (Warteschlange nur für Neuanlage und Abhaken) mit PR #159 umgesetzt, Gerätetest durch Nils steht aus.',
          status: 'active',
          issue: 137,
        },
        {
          name: 'Volle Offline-Sync-Engine',
          detail:
            'Outbox, Deltas, Mehrtab/Konto-Fences (DSL-Backlog); zurückgestellt, nur bei nachgewiesenem Bedarf.',
          status: 'paused',
          issue: 29,
        },
      ],
    },
    {
      id: '05',
      phase: 'full',
      title: 'Große Streams & Upgrade-Sicherheit',
      description:
        'Performance für große Listen; Queue-sichere Upgrades erst mit einer vollen Sync-Engine.',
      status: 'planned',
      features: [
        {
          name: 'Flüssige große Streams',
          detail:
            'Fensterung, Auswahl/Drag und Suche für reale Datenmengen; vorhandene Onlinefunktionen erhalten.',
          status: 'planned',
          issue: 31,
        },
        {
          name: 'Updates ohne Queueverlust',
          detail:
            'Installierbarkeit kommt mit dem minimalen Offline (#137); Upgrade-Garantien für eine volle Queue erst mit der Sync-Engine.',
          status: 'paused',
          issue: 36,
        },
        {
          name: 'Updates & Epoch-Recovery',
          detail:
            'Queue-sichere Upgrades und Restore-Recovery; nur zusammen mit der vollen Sync-Engine.',
          status: 'paused',
          issue: 38,
        },
      ],
    },
    {
      id: '06',
      phase: 'full',
      title: 'Geräte- & Vollabnahme',
      description:
        'Echte Hardware, Sicherheit und Mehrclient-Fehlerfälle getrennt von synthetischen Browsertests.',
      status: 'evidence',
      features: [
        {
          name: 'Vivaldi/Gboard prüfen',
          detail:
            'Echter Zieltelefon-Nachweis aus #11 fehlt; Emulation genügt nicht.',
          status: 'evidence',
          issue: 11,
        },
        {
          name: 'Sicherheit & Sync-Qualität',
          detail:
            'Isolation, Zugänglichkeit und Mehrclient-Fehlertraces in der Vollversion.',
          status: 'planned',
          issue: 40,
        },
        {
          name: 'Vollversions-Abnahme',
          detail:
            'Historische 42 ACs nicht durch V1-Teilabnahme als erfüllt werten.',
          status: 'planned',
          issue: 49,
        },
      ],
    },
    {
      id: '07',
      phase: 'later',
      title: 'Produktideen nach MVP',
      description:
        'Unabhängige spätere Features. Planung ist keine Implementierungsfreigabe.',
      status: 'planned',
      features: [
        {
          name: 'Fälligkeit & Uhrzeit',
          detail:
            'Rechtsbündiges Badge; Icon mit Date-Time-Picker und direkte Tastatureingabe.',
          status: 'planned',
          issue: 125,
        },
        {
          name: 'Kurze Links & Vorschau',
          detail:
            'Kurze Links und Vorschau mit Bild ausgeliefert und von Nils abgenommen (11.11.).',
          status: 'delivered',
          issue: 126,
        },
        {
          name: 'Suche über alle Streams',
          detail:
            'Inhaltssuche in der Übersicht mit Ausschnitt und Sprung in die Treffernavigation (ADR-27); von Nils am 12.11. auf dem Telefon abgenommen.',
          status: 'delivered',
          issue: 179,
        },
        {
          name: 'Filter „Abgehakte anzeigen“',
          detail:
            'Checkbox im Stream (Standard an, pro Gerät und Konto), erweiterbare Filterlogik; Animation beim Aussortieren und Umsortieren; Nachbesserungen nach Telefontest (#187); von Nils am 13.11. auf dem Telefon abgenommen.',
          status: 'delivered',
          issue: 184,
        },
        {
          name: 'Blasen-Design & Akzentfarbe',
          detail:
            'Einträge als Blasen über die volle Breite, Überschriften als Chip; Akzentfarbe aus sechs Farben wählbar (Lila Standard, pro Gerät). Telefonabnahme durch Nils offen.',
          status: 'evidence',
          issue: 195,
        },
        {
          name: 'Bilder mit Captions',
          detail: 'Bildeinträge und Bildunterschrift.',
          status: 'planned',
          reference: 'LATER-01',
        },
        {
          name: 'Darstellung & Hintergründe',
          detail:
            'Dark Mode (von Nils gewünscht, #164) und dezente Hintergrundbilder.',
          status: 'planned',
          issue: 164,
        },
        {
          name: 'KI-Vorschläge & Erinnerungen',
          detail:
            'Nur nach separaten Entscheidungen zu Schlüssel, Daten und Benachrichtigungen.',
          status: 'planned',
          reference: 'LATER-04/05',
        },
        {
          name: 'Geteilte Streams',
          detail:
            'Sharing-Rechte sind ein späteres, separates Thema. VPN (LATER-08) ist durch ADR-23 vorgezogen, siehe Epic 04.',
          status: 'planned',
          reference: 'LATER-07',
        },
      ],
    },
  ],
};

export const phaseLabels: Record<RoadmapPhase, string> = {
  v1: 'Online-V1',
  mvp: 'Ergänzendes MVP',
  full: 'Vollversion & Nachweise',
  later: 'Nach MVP',
};

export const statusLabels: Record<RoadmapStatus, string> = {
  delivered: 'Integriert',
  active: 'In Arbeit',
  evidence: 'Nachweis offen',
  planned: 'Geplant',
  paused: 'Pausiert',
};
