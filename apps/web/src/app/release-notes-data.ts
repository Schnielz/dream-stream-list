/**
 * #389: the newest release only, imported by the lazy dialog alone. Every
 * release PR replaces the items and raises the id (docs/DEVELOPMENT.md).
 */
export const RELEASE_NOTES: {
  readonly id: number;
  readonly items: readonly { readonly de: string; readonly en: string }[];
} = {
  id: 4,
  items: [
    {
      de: 'Die App hat einen neuen Look. In der Übersicht siehst du jetzt den letzten Eintrag und wie viele Einträge noch offen sind.',
      en: 'The app has a new look. The overview now shows the latest entry and how many entries are still open.',
    },
    {
      de: 'Jeder Stream kann einen eigenen Hintergrund haben: Tippe im Stream auf den Namen und wähle ein Motiv.',
      en: 'Every stream can have its own background: tap the name inside the stream and pick a pattern.',
    },
    {
      de: 'Überschriften und Bilder fügst du jetzt über das Plus neben der Eingabe hinzu. Das Auge oben blendet Abgehaktes aus.',
      en: 'Add headings and pictures with the plus next to the input. The eye at the top hides checked entries.',
    },
  ],
};
