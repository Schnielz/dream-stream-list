/** Shared DOM boundary: neither accent changes nor mode changes undo the other. */
export const DARK_THEME_COLOR = '#1C2029';

export function updateBrowserTheme(doc: Document): void {
  const root = doc.documentElement;
  const dark = root.dataset['theme'] === 'dark';
  doc
    .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    .forEach((meta, index) => {
      // Keep one unambiguous runtime value; media-specific entries are startup only.
      if (index > 0) {
        meta.remove();
        return;
      }
      meta.removeAttribute('media');
      meta.content = dark
        ? DARK_THEME_COLOR
        : (root.dataset['accentThemeColor'] ?? '#6E4FC1');
    });
}
