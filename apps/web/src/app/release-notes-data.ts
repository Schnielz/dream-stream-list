/**
 * #389: the newest release only, imported by the lazy dialog alone. Every
 * release PR replaces the items and raises the id (docs/DEVELOPMENT.md).
 */
export const RELEASE_NOTES: {
  readonly id: number;
  readonly items: readonly { readonly de: string; readonly en: string }[];
} = {
  id: 5,
  items: [
    {
      de: 'Du kannst je Stream die Zahl offener Einträge in der Übersicht ausblenden: über das Menü ⋮ oder in „Stream bearbeiten“.',
      en: 'You can hide the number of open entries for each stream in the overview: from the ⋮ menu or in “Edit stream”.',
    },
    {
      de: 'Einen Stream kannst du jetzt auch in „Stream bearbeiten“ archivieren oder wiederherstellen.',
      en: 'You can now also archive or restore a stream in “Edit stream”.',
    },
  ],
};
