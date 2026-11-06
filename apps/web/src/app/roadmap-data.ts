// Reviewed snapshot, not a GitHub API client. Update together with docs/ROADMAP.md.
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
  asOf: '06.11.2026',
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
            'Teilkorrekturen integriert, #107 als Gesamtergebnis noch offen.',
          status: 'active',
          issue: 107,
        },
        {
          name: 'Private Streams verwalten',
          detail:
            'Anlegen, Umbenennen, Löschen in Draft-PR #120; Standardstream nie löschen.',
          status: 'active',
          issue: 119,
        },
        {
          name: 'Zwischen Streams wechseln',
          detail:
            'S2 nach S1; Drafts und unklare Writes nicht verlieren oder falsch zuordnen.',
          status: 'planned',
          issue: 1,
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
            'Nutzbare Teilfunktionen vorhanden, echte Ziel-/Neustart- und Restore-Nachweise offen.',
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
      phase: 'full',
      title: 'Offline bearbeiten & sicher synchronisieren',
      description:
        'Durchgängiger Pfad für dauerhafte lokale Absichten, Aufklärung und geräteübergreifenden Abgleich.',
      status: 'planned',
      features: [
        {
          name: 'Dauerhafte lokale Absichten',
          detail:
            'Lokaler Speicher, Queue und accountgebundene Projektion. Online-V1 hat keine Outbox.',
          status: 'planned',
          issue: 23,
        },
        {
          name: 'Serverbefehle & Deltas',
          detail:
            'Atomare Umschläge, Retryschutz, Reihenfolge und Current-State-Deltas.',
          status: 'planned',
          issue: 21,
        },
        {
          name: 'Sichere Client-Reconciliation',
          detail:
            'Mehrtab, Undo, Reauth und Logout als ein nutzbarer Offlinepfad.',
          status: 'planned',
          issue: 29,
        },
      ],
    },
    {
      id: '05',
      phase: 'full',
      title: 'Große Streams & installierbare App',
      description:
        'Performance, Offline-Start und Updates ohne Verlust offener Arbeit.',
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
          name: 'Installierbare PWA',
          detail:
            'Offline-Neustart und Bedienung nach gesicherter Offlinebasis.',
          status: 'planned',
          issue: 36,
        },
        {
          name: 'Updates & Epoch-Recovery',
          detail:
            'Queue-sichere Upgrades und Restore-Recovery; nutzbares Backup als Fähigkeit nötig.',
          status: 'planned',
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
            'Original-URL erhalten; sichere, datensparsame Webseitenvorschau.',
          status: 'planned',
          issue: 126,
        },
        {
          name: 'Bilder mit Captions',
          detail: 'Bildeinträge und Bildunterschrift.',
          status: 'planned',
          reference: 'LATER-01',
        },
        {
          name: 'Darstellung & Hintergründe',
          detail: 'Heller/dunkler Modus und dezente Hintergrundbilder.',
          status: 'planned',
          reference: 'LATER-02/03',
        },
        {
          name: 'KI-Vorschläge & Erinnerungen',
          detail:
            'Nur nach separaten Entscheidungen zu Schlüssel, Daten und Benachrichtigungen.',
          status: 'planned',
          reference: 'LATER-04/05',
        },
        {
          name: 'Geteilte Streams & VPN',
          detail:
            'Sharing-Rechte und VPN-Einrichtung sind spätere, separate Themen.',
          status: 'planned',
          reference: 'LATER-07/08',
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
