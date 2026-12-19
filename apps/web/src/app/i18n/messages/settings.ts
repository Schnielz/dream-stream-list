import { defineMessages } from '../messages.js';

/**
 * #352 (ADR-39 §1/§4): settings dialog chrome, the existing pickers and the
 * new language picker. German stays byte-identical with the existing UI.
 */
export const settings = defineMessages(
  {
    'settings.title': 'Einstellungen',
    'settings.closeAriaLabel': 'Einstellungen schließen',
    'settings.appearance': 'Darstellung',
    'settings.appearanceSystem': 'System',
    'settings.appearanceLight': 'Hell',
    'settings.appearanceDark': 'Dunkel',
    'settings.accent': 'Akzentfarbe',
    'settings.accentLila': 'Lila',
    'settings.accentBlau': 'Blau',
    'settings.accentPetrol': 'Petrol',
    'settings.accentGruen': 'Grün',
    'settings.accentOrange': 'Orange',
    'settings.accentBeere': 'Beere',
    'settings.language': 'Sprache',
    'settings.languageGerman': 'Deutsch',
    'settings.languageEnglish': 'English',
    'settings.languageSaveFailed': 'Sprache konnte nicht gespeichert werden.',
    'settings.pushTitle': 'Benachrichtigungen auf diesem Gerät',
    'settings.pushUnsupported':
      'Dieser Browser kann keine Benachrichtigungen empfangen. iPhone: erst zum Home-Bildschirm hinzufügen.',
    'settings.pushUnavailable':
      'Der Server versendet keine Benachrichtigungen.',
    'settings.pushDenied':
      'Benachrichtigungen sind für diese Seite blockiert. Freigabe in den Browser-Einstellungen.',
    'settings.pushOff': 'Aus.',
    'settings.pushEnable': 'Aktivieren',
    'settings.pushOn': 'An – Erinnerungen kommen auf dieses Gerät.',
    'settings.pushDisable': 'Aus',
    'settings.pushTest': 'Testbenachrichtigung senden',
    'settings.pushEndpointNotAllowed':
      'Dieser Browser nutzt einen nicht freigegebenen Push-Dienst.',
    'settings.pushEnableFailed':
      'Benachrichtigungen konnten nicht aktiviert werden.',
    'settings.pushRegisterFailed': 'Gerät konnte nicht angemeldet werden.',
    'settings.pushUnregisterFailed':
      'Abmelden des Geräts fehlgeschlagen – erneut versuchen.',
    'settings.pushTestSent': 'Testbenachrichtigung gesendet.',
    'settings.pushTestRejected': 'Testbenachrichtigung abgelehnt.',
    'settings.pushTestUnclear': 'Ausgang der Testbenachrichtigung unklar.',
    'settings.pushTestTooMany':
      'Zu viele Testbenachrichtigungen – bitte kurz warten.',
    'settings.pushTestFailed': 'Testbenachrichtigung nicht gesendet.',
  },
  {
    'settings.title': 'Settings',
    'settings.closeAriaLabel': 'Close settings',
    'settings.appearance': 'Appearance',
    'settings.appearanceSystem': 'System',
    'settings.appearanceLight': 'Light',
    'settings.appearanceDark': 'Dark',
    'settings.accent': 'Accent colour',
    'settings.accentLila': 'Purple',
    'settings.accentBlau': 'Blue',
    'settings.accentPetrol': 'Teal',
    'settings.accentGruen': 'Green',
    'settings.accentOrange': 'Orange',
    'settings.accentBeere': 'Berry',
    'settings.language': 'Language',
    'settings.languageGerman': 'Deutsch',
    'settings.languageEnglish': 'English',
    'settings.languageSaveFailed': "Couldn't save the language.",
    'settings.pushTitle': 'Notifications on this device',
    'settings.pushUnsupported':
      "This browser can't receive notifications. iPhone: add to the home screen first.",
    'settings.pushUnavailable': "The server doesn't send notifications.",
    'settings.pushDenied':
      'Notifications are blocked for this site. Allow them in your browser settings.',
    'settings.pushOff': 'Off.',
    'settings.pushEnable': 'Enable',
    'settings.pushOn': 'On – reminders arrive on this device.',
    'settings.pushDisable': 'Off',
    'settings.pushTest': 'Send test notification',
    'settings.pushEndpointNotAllowed':
      "This browser uses a push service that isn't allowed.",
    'settings.pushEnableFailed': "Couldn't turn on notifications.",
    'settings.pushRegisterFailed': "Couldn't register this device.",
    'settings.pushUnregisterFailed': "Couldn't remove this device – try again.",
    'settings.pushTestSent': 'Test notification sent.',
    'settings.pushTestRejected': 'Test notification rejected.',
    'settings.pushTestUnclear': 'Test notification outcome unclear.',
    'settings.pushTestTooMany':
      'Too many test notifications – please wait a moment.',
    'settings.pushTestFailed': 'Test notification not sent.',
  },
);
