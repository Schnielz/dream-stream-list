/**
 * #352 (ADR-39 §4): a typed message catalog with German and English kept in
 * lockstep by the type system. `defineMessages(de, en)` requires `en` to
 * have exactly the keys of `de` (a missing or extra English key is a
 * compile error); the values returned are exactly what was passed in.
 */
export function defineMessages<const D extends Record<string, string>>(
  de: D,
  en: { [K in keyof D]: string },
): { readonly de: D; readonly en: { [K in keyof D]: string } } {
  return { de, en };
}
