/**
 * #389: the newest release only, imported by the lazy dialog alone. Every
 * release PR replaces the items and raises the id (docs/DEVELOPMENT.md).
 */
export const RELEASE_NOTES: {
  readonly id: number;
  readonly items: readonly { readonly de: string; readonly en: string }[];
} = {
  id: 1,
  items: [
    {
      de: 'Gelöschte Einträge lassen sich 7 Tage lang wiederherstellen: auf den Streamnamen tippen, dann „Gelöschte Einträge“.',
      en: 'Deleted entries can be restored for 7 days: tap the stream name, then "Deleted entries".',
    },
    {
      de: '„Was ist neu?“ zeigt dir nach einem Update die Neuerungen. Du findest es auch im Kontomenü.',
      en: '"What\'s new?" shows you what changed after an update. You can also find it in the account menu.',
    },
    {
      de: 'Klarere Hinweise, wenn ein Bild nicht gespeichert werden kann.',
      en: "Clearer messages when an image can't be saved.",
    },
  ],
};
