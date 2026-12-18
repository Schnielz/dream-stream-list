import { defineMessages } from '../messages';

/**
 * #352 (ADR-39 §1/§4): settings dialog chrome, the existing pickers and the
 * new language picker. German stays byte-identical with the existing UI.
 */
export const settings = defineMessages(
  {
    'settings.title': 'Einstellungen',
    'settings.appearance': 'Darstellung',
    'settings.appearanceSystem': 'System',
    'settings.appearanceLight': 'Hell',
    'settings.appearanceDark': 'Dunkel',
    'settings.language': 'Sprache',
    'settings.languageGerman': 'Deutsch',
    'settings.languageEnglish': 'English',
    'settings.languageSaveFailed': 'Sprache konnte nicht gespeichert werden.',
  },
  {
    'settings.title': 'Settings',
    'settings.appearance': 'Appearance',
    'settings.appearanceSystem': 'System',
    'settings.appearanceLight': 'Light',
    'settings.appearanceDark': 'Dark',
    'settings.language': 'Language',
    'settings.languageGerman': 'Deutsch',
    'settings.languageEnglish': 'English',
    'settings.languageSaveFailed': "Couldn't save the language.",
  },
);
