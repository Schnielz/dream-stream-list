import { defineMessages } from '../messages';

/** #352: shell chrome (nav, header); filled in leaf A. */
export const shell = defineMessages(
  {
    'shell.source': 'Quelle:',
    'shell.clarify': 'Klären',
    'shell.newVersionAvailable': 'Neue Version verfügbar',
    'shell.reload': 'Neu laden',
    'shell.account': 'Konto',
    'shell.sharedContentWaiting':
      'Geteilter Inhalt wartet. Nach der Anmeldung wählst du den Stream.',
    'shell.username': 'Benutzername',
    'shell.password': 'Passwort',
    'shell.signIn': 'Anmelden',
    'shell.register': 'Registrieren',
    'shell.signOut': 'Abmelden',
    'shell.invitationLinkOpened':
      'Einladungslink geöffnet. Bitte anmelden – danach kannst du die Einladung ansehen und annehmen.',
    'shell.streamsAndEntries': 'Streams und Einträge',
    'shell.reconnect': 'Erneut verbinden',
    'shell.closeAccountMenu': 'Konto schließen',
    'shell.openAccountMenu': 'Konto öffnen',
    'shell.settings': 'Einstellungen',
    'shell.agentTokens': 'Agenten-Tokens',
    'shell.backToStreamList': 'Zurück zur Streamliste',
    'shell.editStream': 'Stream bearbeiten: {name}',
    'shell.santaDialogTitle': 'Ein Blick in die Weihnachtswerkstatt',
    'shell.closeSantaIllustration': 'Weihnachtsillustration schließen',
    'shell.santaAlt':
      'Weihnachtsmann von hinten am Holztisch vor Kamin und geschmücktem Weihnachtsbaum. Er hält ein Tablet mit Dream Stream List, der Wunschliste und dem Eintrag RuhrTop Card.',
    'shell.scrollSpikeIntro':
      'Risikospitze für variable Zeilenhöhen – keine Produktfunktionen.',
    'shell.scrollSpikeHeading': 'CDK-Messfenster mit 10.000 Einträgen',
    'shell.scrollSpikeDescription':
      'Lokaler Chromium-Nachweis für stabile IDs, gemessene Höhen und Scroll-Anker.',
    'shell.scrollSpikeToBottom': 'Zum unteren Ende',
    'shell.scrollSpikeJump': 'Zu Eintrag 5000 springen',
    'shell.scrollSpikeInsertAbove': 'Eintrag oberhalb des Leseankers ergänzen',
    'shell.scrollSpikeRemoteEntry':
      'Remote ergänzter mehrzeiliger Eintrag\noberhalb des Leseankers.',
    'shell.signInToSendOne': 'Anmelden, um {count} Änderung zu senden',
    'shell.signInToSendOther': 'Anmelden, um {count} Änderungen zu senden',
    'shell.changesWaitingOne': '{count} Änderung wartet',
    'shell.changesWaitingOther': '{count} Änderungen warten',
    'shell.changesWaitingPausedOne':
      '{count} Änderung wartet – Senden angehalten',
    'shell.changesWaitingPausedOther':
      '{count} Änderungen warten – Senden angehalten',
    'shell.unsentChangesWillBeLostOne':
      '{count} Änderung ist noch nicht gesendet und geht beim Abmelden verloren.',
    'shell.unsentChangesWillBeLostOther':
      '{count} Änderungen sind noch nicht gesendet und gehen beim Abmelden verloren.',
    'shell.moreChangesSinceRetry':
      'Es sind inzwischen weitere Änderungen hinzugekommen. Bitte Abmeldung erneut versuchen.',
    'shell.offline': 'Offline',
    'shell.offlineNotSending': 'Offline – Änderungen werden nicht gesendet',
    'shell.offlineUnconfirmedSignIn': 'Offline – Anmeldung nicht geprüft',
    'shell.offlineStatusStamp': '{status} – Stand von {stamp}',
    'shell.scrollSpikeMultilineRisk': 'Mehrzeiliger Risikoeintrag',
    'shell.scrollSpikeMultilineEntry': 'Mehrzeiliger Eintrag {index}',
    'shell.scrollSpikeStablePosition':
      'Leseposition bleibt an der stabilen ID.',
    'shell.scrollSpikeEntry': 'Eintrag {index}',
    'shell.priceEmptyError': 'Bitte einen Betrag eingeben.',
    'shell.priceFormatError':
      'Der Preis ist ungültig. Bitte so eingeben: 12,99',
    'shell.priceDecimalsError':
      'Der Preis hat zu viele Nachkommastellen (höchstens zwei).',
    'shell.priceNegativeError': 'Der Preis darf nicht negativ sein.',
    'shell.priceRangeError': 'Der Preis ist zu groß (höchstens 999.999,99).',
    'shell.priceCurrencyError':
      'Die Währung im Preisfeld passt nicht zur Auswahl.',
    'shell.dueDateFormatError':
      'Das Datum ist ungültig. Bitte so eingeben: 17.11.2026 oder 1711',
    'shell.dueDateInvalidError': 'Dieses Datum gibt es nicht.',
    'shell.dueDateRangeError': 'Das Datum muss zwischen 2000 und 2099 liegen.',
    'shell.dueTimeFormatError':
      'Die Uhrzeit ist ungültig. Bitte so eingeben: 14:30 oder 1430',
    'shell.dueTimeInvalidError':
      'Diese Uhrzeit gibt es nicht (00:00 bis 23:59).',
    'shell.dueTimeRangeError':
      'Die Uhrzeit liegt außerhalb des erlaubten Bereichs.',
    'shell.dueTimeWithoutDateError':
      'Bitte auch ein Datum eingeben – eine Uhrzeit allein wird nicht gespeichert.',
    'shell.streamStateChangedReload': 'Streamstand geändert. Bitte neu laden.',
    'shell.sessionChangedOtherTab':
      'Sitzung in einem anderen Tab geändert. Bitte erneut anmelden.',
    'shell.sessionUnconfirmedLocked':
      'Sitzung nicht bestätigt. Lokal gesperrt; bitte Abmeldung erneut versuchen.',
    'shell.imagesStillSavingWait':
      'An diesem Eintrag werden noch Bilder gespeichert. Bitte warten oder die offenen Bilder zuerst klären.',
    'shell.sharedReminderRemoved':
      'Gemeinsame Erinnerung entfernt (keine Fälligkeit).',
    'shell.uploadsSendQuoted': '„Uploads senden“',
    'shell.uploadsCheckQuoted': '„Uploads prüfen“',
    'shell.resendQuoted': '„Erneut senden“',
    'shell.imagesNotConfirmedYet':
      'Bilder noch nicht bestätigt. Erst {next}; Entwurf bleibt erhalten.',
    'shell.checkmarkNotSavedOnDevice':
      'Haken konnte nicht auf dem Gerät gespeichert werden.',
    'shell.offlineNotSentDraftKept':
      'Offline: nicht gesendet. Entwurf bleibt erhalten.',
    'shell.savePending': 'Speicherung ausstehend …',
    'shell.undoNotPossibleStreamChanged':
      'Nicht mehr möglich: Stream wurde inzwischen geändert',
    'shell.changeRejectedRetryPossible':
      'Änderung abgelehnt: Der Stream wurde inzwischen geändert. Dein Ziel ist unverändert – „Erneut speichern“ sendet deinen Entwurf bewusst noch einmal.',
    'shell.changeRejectedCheckDraft':
      'Änderung abgelehnt. Aktuellen Stand und erhaltenen Entwurf prüfen; kein automatischer Merge.',
    'shell.outcomeUnclearDraftKept':
      'Ausgang unklar. Nicht erneut senden; Ergebnis aufklären. Entwurf bleibt erhalten.',
    'shell.definitelyNotExecuted':
      'Sicher nicht ausgeführt. Entwurf prüfen und bewusst erneut speichern.',
    'shell.outcomeUnclearClarificationFailed':
      'Ausgang unklar. Aufklärung fehlgeschlagen; weiterhin gesperrt.',
    'shell.imagesSaving': 'Bilder werden gespeichert …',
    'shell.imagesNotSavedCheckState':
      'Bilder nicht gespeichert. Aktuellen Stand prüfen; Dateien bleiben erhalten.',
    'shell.outcomeUnclearFilesKept':
      'Ausgang unklar. Nicht erneut senden; Ergebnis aufklären. Dateien bleiben erhalten.',
    'shell.sessionExpiredDraftKept':
      'Sitzung abgelaufen. Bitte neu anmelden – Entwurf und wartende Änderungen bleiben erhalten.',
    'shell.sessionExpiredSignInAgain':
      'Sitzung abgelaufen. Bitte erneut anmelden.',
    'shell.discardForeignChanges':
      'Auf diesem Gerät warten {count} Änderungen eines anderen Kontos. Verwerfen und fortfahren?',
    'shell.discard': 'Verwerfen',
    'shell.discardOpenImagesOnSignOut':
      'Offene Bildauswahl und Bildvorgänge beim Abmelden verwerfen? Unklare Vorgänge können bereits gespeichert sein.',
    'shell.notSavedOnDeviceDraftKept':
      'Konnte nicht auf dem Gerät gespeichert werden. Entwurf bleibt erhalten.',
    'shell.streamNoLongerAccessibleImagesDiscarded':
      'Ein Stream ist nicht mehr zugänglich. Dort noch nicht gespeicherte Bilder wurden verworfen.',
    'shell.sessionChecking': 'Sitzung wird geprüft …',
    'shell.streamsLoadFailed': 'Streams konnten nicht geladen werden.',
    'shell.registrationTakingLonger':
      'Registrierung dauert länger. Der Ausgang ist unbekannt; das Konto kann bereits bestehen.',
    'shell.registrationSuccess': 'Registrierung erfolgreich. Bitte anmelden.',
    'shell.usernameTaken': 'Benutzername bereits vergeben.',
    'shell.registrationFailedOrUnclear':
      'Registrierung fehlgeschlagen oder Ausgang unklar.',
    'shell.signInTakingLonger':
      'Anmeldung dauert länger. Der Ausgang ist noch unbekannt.',
    'shell.signInFailedOrSessionExpired':
      'Anmeldung fehlgeschlagen oder Sitzung abgelaufen.',
    'shell.signInUnconfirmedPossiblyActive':
      'Anmeldung nicht bestätigt; Sitzung möglicherweise aktiv. Bitte Abmeldung erneut versuchen.',
    'shell.entriesLoading': 'Einträge werden geladen …',
    'shell.entriesLoadFailed': 'Einträge konnten nicht geladen werden.',
    'shell.fallbackThisStream': 'diesen Stream',
    'shell.signOutOnlyAfterSaveSettled':
      'Abmeldung erst nach Abschluss und gegebenenfalls Aufklärung der Speicherung möglich.',
    'shell.signOutPending': 'Abmeldung ausstehend …',
    'shell.signOutTakingLonger':
      'Abmeldung dauert länger. Der Ausgang ist noch unbekannt.',
    'shell.signOutUnconfirmedLocked':
      'Abmeldung nicht bestätigt. Lokal gesperrt; bitte erneut versuchen.',
    'shell.notSavedFieldError': 'Nicht gespeichert. {error}',
    'shell.outcomeClarificationPending': 'Ergebnisaufklärung ausstehend …',
    'shell.connectionInterruptedQueued':
      'Verbindung unterbrochen – die Änderung wartet und wird automatisch geklärt.',
    'shell.deleted': 'Gelöscht.',
    'shell.undoLabel': 'Rückgängig ({seconds} s)',
    'shell.closeMessage': 'Meldung schließen',
  },
  {
    'shell.source': 'Source:',
    'shell.clarify': 'Clarify',
    'shell.newVersionAvailable': 'New version available',
    'shell.reload': 'Reload',
    'shell.account': 'Account',
    'shell.sharedContentWaiting':
      'Shared content is waiting. Pick the stream after signing in.',
    'shell.username': 'Username',
    'shell.password': 'Password',
    'shell.signIn': 'Sign in',
    'shell.register': 'Sign up',
    'shell.signOut': 'Sign out',
    'shell.invitationLinkOpened':
      'Invitation link opened. Sign in to view and accept the invitation.',
    'shell.streamsAndEntries': 'Streams and entries',
    'shell.reconnect': 'Reconnect',
    'shell.closeAccountMenu': 'Close account menu',
    'shell.openAccountMenu': 'Open account menu',
    'shell.settings': 'Settings',
    'shell.agentTokens': 'Agent tokens',
    'shell.backToStreamList': 'Back to stream list',
    'shell.editStream': 'Edit stream: {name}',
    'shell.santaDialogTitle': 'A peek into the Christmas workshop',
    'shell.closeSantaIllustration': 'Close Christmas illustration',
    'shell.santaAlt':
      'Santa seen from behind at a wooden table by the fireplace in front of a decorated Christmas tree. He is holding a tablet with Dream Stream List, the wishlist, and the RuhrTop Card entry.',
    'shell.scrollSpikeIntro':
      'Risk spike for variable row heights – not a product feature.',
    'shell.scrollSpikeHeading': 'CDK measurement window with 10,000 entries',
    'shell.scrollSpikeDescription':
      'Local Chromium proof for stable IDs, measured heights, and scroll anchors.',
    'shell.scrollSpikeToBottom': 'To the bottom',
    'shell.scrollSpikeJump': 'Jump to entry 5000',
    'shell.scrollSpikeInsertAbove': 'Add entry above the reading anchor',
    'shell.scrollSpikeRemoteEntry':
      'Remote-added multi-line entry\nabove the reading anchor.',
    'shell.signInToSendOne': 'Sign in to send {count} change',
    'shell.signInToSendOther': 'Sign in to send {count} changes',
    'shell.changesWaitingOne': '{count} change waiting',
    'shell.changesWaitingOther': '{count} changes waiting',
    'shell.changesWaitingPausedOne': '{count} change waiting – sending paused',
    'shell.changesWaitingPausedOther':
      '{count} changes waiting – sending paused',
    'shell.unsentChangesWillBeLostOne':
      "{count} change hasn't been sent yet and will be lost on sign-out.",
    'shell.unsentChangesWillBeLostOther':
      "{count} changes haven't been sent yet and will be lost on sign-out.",
    'shell.moreChangesSinceRetry':
      'More changes have come in since. Please try signing out again.',
    'shell.offline': 'Offline',
    'shell.offlineNotSending': "Offline – changes aren't being sent",
    'shell.offlineUnconfirmedSignIn': 'Offline – sign-in not verified',
    'shell.offlineStatusStamp': '{status} – as of {stamp}',
    'shell.scrollSpikeMultilineRisk': 'Multi-line risk entry',
    'shell.scrollSpikeMultilineEntry': 'Multi-line entry {index}',
    'shell.scrollSpikeStablePosition':
      'The reading position stays on the stable ID.',
    'shell.scrollSpikeEntry': 'Entry {index}',
    'shell.priceEmptyError': 'Please enter an amount.',
    'shell.priceFormatError':
      "That price isn't valid. Try something like: 12.99",
    'shell.priceDecimalsError':
      'The price has too many decimal places (at most two).',
    'shell.priceNegativeError': "The price can't be negative.",
    'shell.priceRangeError': 'The price is too large (at most 999,999.99).',
    'shell.priceCurrencyError':
      "The currency in the price field doesn't match the selection.",
    'shell.dueDateFormatError':
      "That date isn't valid. Try something like: 11/17/2026 or 1117",
    'shell.dueDateInvalidError': "That date doesn't exist.",
    'shell.dueDateRangeError': 'The date must be between 2000 and 2099.',
    'shell.dueTimeFormatError':
      "That time isn't valid. Try something like: 14:30 or 1430",
    'shell.dueTimeInvalidError': "That time doesn't exist (00:00 to 23:59).",
    'shell.dueTimeRangeError': 'The time is outside the allowed range.',
    'shell.dueTimeWithoutDateError':
      "Please also enter a date – a time on its own isn't saved.",
    'shell.streamStateChangedReload': 'Stream state changed. Please reload.',
    'shell.sessionChangedOtherTab':
      'Session changed in another tab. Please sign in again.',
    'shell.sessionUnconfirmedLocked':
      'Session not confirmed. Locked locally; please try signing out again.',
    'shell.imagesStillSavingWait':
      'Images for this entry are still being saved. Wait or resolve the open images first.',
    'shell.sharedReminderRemoved': 'Shared reminder removed (no due date).',
    'shell.uploadsSendQuoted': '"Send uploads"',
    'shell.uploadsCheckQuoted': '"Check uploads"',
    'shell.resendQuoted': '"Resend"',
    'shell.imagesNotConfirmedYet':
      'Images not confirmed yet. First {next}; the draft is kept.',
    'shell.checkmarkNotSavedOnDevice':
      "The checkmark couldn't be saved on this device.",
    'shell.offlineNotSentDraftKept': 'Offline: not sent. The draft is kept.',
    'shell.savePending': 'Saving …',
    'shell.undoNotPossibleStreamChanged':
      'No longer possible: the stream has changed since',
    'shell.changeRejectedRetryPossible':
      'Change rejected: the stream has changed since. Your target is unchanged – "Save again" deliberately sends your draft once more.',
    'shell.changeRejectedCheckDraft':
      'Change rejected. Check the current state and the kept draft; no automatic merge.',
    'shell.outcomeUnclearDraftKept':
      "Outcome unclear. Don't send again; resolve the result. The draft is kept.",
    'shell.definitelyNotExecuted':
      'Definitely not carried out. Check the draft and deliberately save again.',
    'shell.outcomeUnclearClarificationFailed':
      'Outcome unclear. Resolving it failed; still locked.',
    'shell.imagesSaving': 'Saving images …',
    'shell.imagesNotSavedCheckState':
      'Images not saved. Check the current state; the files are kept.',
    'shell.outcomeUnclearFilesKept':
      "Outcome unclear. Don't send again; resolve the result. The files are kept.",
    'shell.sessionExpiredDraftKept':
      'Session expired. Please sign in again – the draft and waiting changes are kept.',
    'shell.sessionExpiredSignInAgain': 'Session expired. Please sign in again.',
    'shell.discardForeignChanges':
      'This device has {count} waiting changes from another account. Discard and continue?',
    'shell.discard': 'Discard',
    'shell.discardOpenImagesOnSignOut':
      'Discard open image selection and image operations on sign-out? Unclear operations may already be saved.',
    'shell.notSavedOnDeviceDraftKept':
      "Couldn't be saved on this device. The draft is kept.",
    'shell.streamNoLongerAccessibleImagesDiscarded':
      'A stream is no longer accessible. Images not yet saved there were discarded.',
    'shell.sessionChecking': 'Checking session …',
    'shell.streamsLoadFailed': "Couldn't load the streams.",
    'shell.registrationTakingLonger':
      'Sign-up is taking longer. The outcome is unknown; the account may already exist.',
    'shell.registrationSuccess': 'Signed up successfully. Please sign in.',
    'shell.usernameTaken': 'That username is already taken.',
    'shell.registrationFailedOrUnclear':
      'Sign-up failed, or the outcome is unclear.',
    'shell.signInTakingLonger':
      'Signing in is taking longer. The outcome is still unknown.',
    'shell.signInFailedOrSessionExpired':
      'Sign-in failed, or the session expired.',
    'shell.signInUnconfirmedPossiblyActive':
      'Sign-in not confirmed; the session may be active. Please try signing out again.',
    'shell.entriesLoading': 'Loading entries …',
    'shell.entriesLoadFailed': "Couldn't load the entries.",
    'shell.fallbackThisStream': 'this stream',
    'shell.signOutOnlyAfterSaveSettled':
      'Signing out is only possible once saving is finished and, if needed, resolved.',
    'shell.signOutPending': 'Signing out …',
    'shell.signOutTakingLonger':
      'Signing out is taking longer. The outcome is still unknown.',
    'shell.signOutUnconfirmedLocked':
      'Sign-out not confirmed. Locked locally; please try again.',
    'shell.notSavedFieldError': 'Not saved. {error}',
    'shell.outcomeClarificationPending': 'Resolving the outcome …',
    'shell.connectionInterruptedQueued':
      'Connection interrupted – the change is waiting and will be resolved automatically.',
    'shell.deleted': 'Deleted.',
    'shell.undoLabel': 'Undo ({seconds}s)',
    'shell.closeMessage': 'Close message',
  },
);
