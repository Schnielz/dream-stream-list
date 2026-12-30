/**
 * #389: the newest release only, imported by the lazy dialog alone. Every
 * release PR replaces the items and raises the id (docs/DEVELOPMENT.md).
 */
export const RELEASE_NOTES: {
  readonly id: number;
  readonly items: readonly { readonly de: string; readonly en: string }[];
} = {
  id: 3,
  items: [
    {
      de: 'Beim Teilen in die App kannst du jetzt mehrere Streams auf einmal wählen.',
      en: 'When sharing to the app, you can now pick several streams at once.',
    },
    {
      de: 'Nach dem Speichern landest du direkt im Stream, bei mehreren in der Streamübersicht.',
      en: 'After saving you go straight to the stream, or to the overview if you picked several.',
    },
  ],
};
