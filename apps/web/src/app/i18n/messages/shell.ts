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
    'shell.invalidInputCheck': 'Eingaben ungültig. Bitte prüfen.',
    'shell.wrongPasswordOrStreamGone':
      'Passwort falsch oder ausgewählter Stream nicht mehr verfügbar.',
    'shell.tokenLimitReached':
      'Höchstens 10 aktive Tokens. Bitte zuerst einen widerrufen.',
    'shell.requestTooLarge': 'Anfrage zu groß.',
    'shell.tooManyAttempts':
      'Zu viele Versuche. Bitte später erneut versuchen.',
    'shell.tokensLoadFailed': 'Tokens konnten nicht geladen werden.',
    'shell.tokenNameHint': 'Name: 1–80 Zeichen, einzeilig, ohne Sonderzeichen.',
    'shell.tokenCreating': 'Token wird angelegt …',
    'shell.tokenCreatedNamed': 'Token „{name}“ angelegt.',
    'shell.tokenCreateUnclearRefresh':
      'Ausgang unklar. Nicht erneut senden; Liste neu laden und prüfen. Einen unbekannten Token dort widerrufen.',
    'shell.tokenRevoked': 'Token widerrufen.',
    'shell.tokenNotFoundReloading':
      'Token nicht gefunden. Liste wird neu geladen.',
    'shell.tokenRevokeUnclear':
      'Ausgang unklar. Widerrufen kann gefahrlos wiederholt werden.',
    'shell.tokenRevokedOne': '1 Token widerrufen.',
    'shell.tokensRevokedOther': '{count} Tokens widerrufen.',
    'shell.tokensRevokeAllUnclear':
      'Ausgang unklar. „Alle Tokens widerrufen“ kann gefahrlos wiederholt werden.',
    'shell.tokenIntroHint':
      'Ein Token erlaubt einem Agenten (z. B. Hermes) den Zugriff auf deine Streams, ohne Passwort. Lege für jeden Agenten einen eigenen Token an.',
    'shell.tokenForNamed': 'Token für „{name}“',
    'shell.tokenShownOnceWarning':
      'Dieser Token wird nur jetzt angezeigt und lässt sich später nicht erneut abrufen. Kopiere ihn jetzt und hinterlege ihn beim Agenten. Wer ihn kennt, hat Zugriff im Rahmen seiner Rechte.',
    'shell.newToken': 'Neuer Token',
    'shell.copy': 'Kopieren',
    'shell.done': 'Fertig',
    'shell.tokenNameLabel': 'Name',
    'shell.tokenNamePlaceholder': 'z. B. Hermann',
    'shell.permissionsLegend': 'Rechte',
    'shell.followsLaterHint': '(folgt später)',
    'shell.deleteWarningText':
      'Was dieser Agent löscht, kannst du in der App nicht wiederherstellen. Nur der Agent selbst kann eine Löschung innerhalb von 5 Sekunden rückgängig machen.',
    'shell.deleteUnderstoodCheckbox': 'Verstanden, der Agent darf löschen',
    'shell.readHintText':
      'Abhaken ohne „Lesen und suchen“: Der Agent sieht keine Texte und muss den Text eines Eintrags genau kennen (z. B. selbst angelegt), sonst lehnt der Server die Änderung ab.',
    'shell.editOverwriteWarningText':
      'Bearbeiten ohne „Lesen und suchen“: Der Agent sieht keine Texte. Kennt er den Text eines Eintrags nicht genau, überschreibt er ihn – auch beim Abhaken.',
    'shell.streamsLegend': 'Streams',
    'shell.allStreamsOption': 'Alle Streams (auch künftige)',
    'shell.selectedStreamsOption': 'Nur ausgewählte Streams',
    'shell.validForLabel': 'Gültig für',
    'shell.passwordConfirmLabel': 'Passwort zur Bestätigung',
    'shell.createTokenButton': 'Token anlegen',
    'shell.reloadList': 'Liste neu laden',
    'shell.activeTokensHeading': 'Aktive Tokens',
    'shell.noTokensYet': 'Noch keine Tokens.',
    'shell.loadingEllipsis': 'Wird geladen …',
    'shell.mayDeleteBadge': 'Darf löschen',
    'shell.expiryDt': 'Ablauf',
    'shell.usageDt': 'Nutzung',
    'shell.revokeConfirmQuestion':
      '„{name}“ widerrufen? Der Agent verliert sofort den Zugriff.',
    'shell.revokeButton': 'Widerrufen',
    'shell.revokeEllipsisButton': 'Widerrufen …',
    'shell.revokeAriaLabel': '„{name}“ widerrufen',
    'shell.revokeAllConfirmQuestion':
      'Alle Tokens widerrufen? Alle Agenten verlieren sofort den Zugriff. Benötigte Tokens danach neu anlegen.',
    'shell.revokeAllButton': 'Alle widerrufen',
    'shell.revokeAllEllipsisButton': 'Alle Tokens widerrufen …',
    'shell.nameRequired': 'Bitte gib einen Namen ein.',
    'shell.nameTooLong': 'Der Name darf höchstens {max} Zeichen lang sein.',
    'shell.scopesRequired': 'Bitte wähle mindestens ein Recht.',
    'shell.deleteConfirmRequired': 'Bitte bestätige den Hinweis zum Löschen.',
    'shell.streamsRequired': 'Bitte wähle mindestens einen Stream.',
    'shell.passwordRequired': 'Bitte gib dein Passwort zur Bestätigung ein.',
    'shell.copied': 'Kopiert.',
    'shell.copyFailed':
      'Kopieren nicht möglich. Bitte den Token markieren und selbst kopieren.',
    'shell.noAccess': 'kein Zugriff',
    'shell.rejoinCreateNewToken':
      '{name} (nach Wiederbeitritt neuen Token anlegen)',
    'shell.noExpiry': 'Kein Ablaufdatum',
    'shell.expiredOn': 'Abgelaufen am {date}',
    'shell.expiresOn': 'Läuft ab am {date}',
    'shell.neverUsed': 'Noch nie benutzt',
    'shell.lastUsedAt': 'Zuletzt benutzt: {date}',
    'shell.expiry30Days': '30 Tage',
    'shell.expiry90Days': '90 Tage',
    'shell.expiry180DaysRecommended': '180 Tage (empfohlen)',
    'shell.expiry1Year': '1 Jahr',
    'shell.scopeReadLong': 'Lesen und suchen',
    'shell.scopeReadShort': 'Lesen',
    'shell.scopeCreateLong': 'Einträge anlegen',
    'shell.scopeCreateShort': 'Anlegen',
    'shell.scopeCheckLong': 'Abhaken und zurücksetzen',
    'shell.scopeCheckShort': 'Abhaken',
    'shell.scopeEditLong': 'Text bearbeiten und verschieben',
    'shell.scopeEditShort': 'Bearbeiten',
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
    'shell.invalidInputCheck': 'Invalid input. Please check.',
    'shell.wrongPasswordOrStreamGone':
      'Wrong password, or the selected stream is no longer available.',
    'shell.tokenLimitReached': 'At most 10 active tokens. Revoke one first.',
    'shell.requestTooLarge': 'Request too large.',
    'shell.tooManyAttempts': 'Too many attempts. Please try again later.',
    'shell.tokensLoadFailed': "Couldn't load the tokens.",
    'shell.tokenNameHint':
      'Name: 1–80 characters, one line, no special characters.',
    'shell.tokenCreating': 'Creating token …',
    'shell.tokenCreatedNamed': 'Token "{name}" created.',
    'shell.tokenCreateUnclearRefresh':
      "Outcome unclear. Don't send again; reload and check the list. Revoke an unknown token there.",
    'shell.tokenRevoked': 'Token revoked.',
    'shell.tokenNotFoundReloading': 'Token not found. Reloading the list.',
    'shell.tokenRevokeUnclear':
      'Outcome unclear. Revoking can safely be repeated.',
    'shell.tokenRevokedOne': '1 token revoked.',
    'shell.tokensRevokedOther': '{count} tokens revoked.',
    'shell.tokensRevokeAllUnclear':
      'Outcome unclear. "Revoke all tokens" can safely be repeated.',
    'shell.tokenIntroHint':
      'A token lets an agent (e.g. Hermes) access your streams without a password. Create a separate token for each agent.',
    'shell.tokenForNamed': 'Token for "{name}"',
    'shell.tokenShownOnceWarning':
      "This token is shown only now and can't be retrieved again later. Copy it now and save it with the agent. Whoever knows it has access within its permissions.",
    'shell.newToken': 'New token',
    'shell.copy': 'Copy',
    'shell.done': 'Done',
    'shell.tokenNameLabel': 'Name',
    'shell.tokenNamePlaceholder': 'e.g. Hermann',
    'shell.permissionsLegend': 'Permissions',
    'shell.followsLaterHint': '(coming later)',
    'shell.deleteWarningText':
      "What this agent deletes can't be restored in the app. Only the agent itself can undo a deletion within 5 seconds.",
    'shell.deleteUnderstoodCheckbox': 'Understood, the agent may delete',
    'shell.readHintText':
      'Checking off without "Read and search": the agent sees no text and must know an entry\'s exact text (e.g. one it created itself), otherwise the server rejects the change.',
    'shell.editOverwriteWarningText':
      'Editing without "Read and search": the agent sees no text. If it doesn\'t know an entry\'s exact text, it overwrites it – even when checking off.',
    'shell.streamsLegend': 'Streams',
    'shell.allStreamsOption': 'All streams (including future ones)',
    'shell.selectedStreamsOption': 'Only selected streams',
    'shell.validForLabel': 'Valid for',
    'shell.passwordConfirmLabel': 'Password to confirm',
    'shell.createTokenButton': 'Create token',
    'shell.reloadList': 'Reload list',
    'shell.activeTokensHeading': 'Active tokens',
    'shell.noTokensYet': 'No tokens yet.',
    'shell.loadingEllipsis': 'Loading …',
    'shell.mayDeleteBadge': 'May delete',
    'shell.expiryDt': 'Expiry',
    'shell.usageDt': 'Usage',
    'shell.revokeConfirmQuestion':
      'Revoke "{name}"? The agent loses access immediately.',
    'shell.revokeButton': 'Revoke',
    'shell.revokeEllipsisButton': 'Revoke …',
    'shell.revokeAriaLabel': 'Revoke "{name}"',
    'shell.revokeAllConfirmQuestion':
      'Revoke all tokens? All agents lose access immediately. Create any needed tokens again afterward.',
    'shell.revokeAllButton': 'Revoke all',
    'shell.revokeAllEllipsisButton': 'Revoke all tokens …',
    'shell.nameRequired': 'Please enter a name.',
    'shell.nameTooLong': 'The name can be at most {max} characters long.',
    'shell.scopesRequired': 'Please choose at least one permission.',
    'shell.deleteConfirmRequired': 'Please confirm the notice about deleting.',
    'shell.streamsRequired': 'Please choose at least one stream.',
    'shell.passwordRequired': 'Please enter your password to confirm.',
    'shell.copied': 'Copied.',
    'shell.copyFailed':
      "Couldn't copy. Please select the token and copy it yourself.",
    'shell.noAccess': 'no access',
    'shell.rejoinCreateNewToken': '{name} (create a new token after rejoining)',
    'shell.noExpiry': 'No expiry',
    'shell.expiredOn': 'Expired on {date}',
    'shell.expiresOn': 'Expires on {date}',
    'shell.neverUsed': 'Never used',
    'shell.lastUsedAt': 'Last used: {date}',
    'shell.expiry30Days': '30 days',
    'shell.expiry90Days': '90 days',
    'shell.expiry180DaysRecommended': '180 days (recommended)',
    'shell.expiry1Year': '1 year',
    'shell.scopeReadLong': 'Read and search',
    'shell.scopeReadShort': 'Read',
    'shell.scopeCreateLong': 'Create entries',
    'shell.scopeCreateShort': 'Create',
    'shell.scopeCheckLong': 'Check off and reset',
    'shell.scopeCheckShort': 'Check off',
    'shell.scopeEditLong': 'Edit and move text',
    'shell.scopeEditShort': 'Edit',
  },
);
