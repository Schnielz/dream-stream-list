import { defineMessages } from '../messages.js';

/**
 * #352: shared words used across several areas. German stays byte-identical
 * with what the app already shows; later leaves add their own usages.
 */
export const common = defineMessages(
  {
    'common.cancel': 'Abbrechen',
    'common.delete': 'Löschen',
    'common.save': 'Speichern',
    'common.close': 'Schließen',
    'common.back': 'Zurück',
  },
  {
    'common.cancel': 'Cancel',
    'common.delete': 'Delete',
    'common.save': 'Save',
    'common.close': 'Close',
    'common.back': 'Back',
  },
);
