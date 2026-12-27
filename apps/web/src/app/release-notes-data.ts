/**
 * #389: the newest release only, imported by the lazy dialog alone. Every
 * release PR replaces the items and raises the id (docs/DEVELOPMENT.md).
 */
export const RELEASE_NOTES: {
  readonly id: number;
  readonly items: readonly { readonly de: string; readonly en: string }[];
} = {
  id: 2,
  items: [
    {
      de: 'Bis zu 5 Streams lassen sich anpinnen, oben und in jedem Ordner: über „⋮“ → „Anpinnen“. Ein Tipp auf die Nadel löst den Pin.',
      en: 'Pin up to 5 streams, at the top level and in each folder: ⋮ → "Pin". Tap the pin to unpin.',
    },
    {
      de: 'Die App startet jetzt immer in der Streamübersicht.',
      en: 'The app now always starts on the stream overview.',
    },
    {
      de: 'Es gibt keinen Standardstream mehr: jeden eigenen Stream kannst du archivieren oder löschen.',
      en: 'There is no default stream any more: you can archive or delete any stream you own.',
    },
  ],
};
