import { defineMessages } from '../messages.js';

/**
 * #352 (ADR-39 §4, leaf B): stream overview, folders, icons and item
 * transfer. German stays byte-identical with what the app already shows.
 */
export const streams = defineMessages(
  {
    // --- stream-list -----------------------------------------------------
    'streams.list.title': 'Streams',
    'streams.list.openCount': '{count} offen',
    'streams.background.title': 'Hintergrund',
    'streams.background.hint': 'Nur für dich auf diesem Gerät',
    'streams.background.ruhig': 'Ruhig',
    'streams.background.verlauf': 'Verlauf',
    'streams.background.punkte': 'Punkte',
    'streams.background.wellen': 'Wellen',
    'streams.background.linien': 'Linien',
    'streams.background.blaetter': 'Blätter',
    'streams.background.sterne': 'Sterne',
    'streams.list.exitFolder': 'Ordner verlassen',
    'streams.list.renameFolderAria': 'Ordner umbenennen: {name}',
    'streams.list.searchInFolderSr': 'Streams in {name} durchsuchen',
    'streams.list.searchAll': 'Streams und Einträge durchsuchen',
    'streams.list.searchInFolderPlaceholder': 'In {name} suchen',
    'streams.list.streamsAria': 'Streams',
    'streams.list.emptyFolder': 'Keine Streams in diesem Ordner.',
    'streams.list.folderCountOne': '{count} Stream',
    'streams.list.folderCountOther': '{count} Streams',
    'streams.list.folderMenuAria': 'Menü für Ordner {name}',
    'streams.list.folderActionsAria': 'Ordneraktionen {name}',
    'streams.list.pin': 'Anpinnen',
    'streams.list.unpin': 'Lösen',
    'streams.list.pinned': 'angepinnt',
    'streams.list.unpinAria': 'Pin von {name} lösen',
    'streams.list.pinLimit':
      'Hier sind schon 5 Streams angepinnt. Löse zuerst einen.',
    'streams.list.pinFailed': 'Anpinnen fehlgeschlagen.',
    'streams.list.unpinFailed': 'Lösen fehlgeschlagen.',
    'streams.list.streamOptionsAria': 'Optionen für {name}',
    'streams.list.streamActionsAria': 'Aktionen für {name}',
    'streams.list.moveToFolderEllipsis': 'In Ordner verschieben …',
    'streams.list.inEntries': 'In Einträgen',
    'streams.list.searching': 'Suche läuft …',
    'streams.list.hits': '{count} Treffer',
    'streams.list.noHits': 'Keine Treffer.',
    'streams.list.offlineNoCache':
      'Offline: Die Einträge sind nicht auf diesem Gerät gespeichert. Die Suche in Einträgen ist erst mit Verbindung wieder möglich.',
    'streams.list.hitsAria': 'Treffer in Einträgen',
    'streams.list.missingOne':
      '{count} Stream ist nicht offline gespeichert und wurde nicht durchsucht.',
    'streams.list.missingOther':
      '{count} Streams sind nicht offline gespeichert und wurden nicht durchsucht.',
    'streams.list.moreHits':
      'Weitere Treffer – bitte die Suche genauer fassen.',
    'streams.list.newFolderAria': 'Neuer Ordner',
    'streams.list.newStreamAria': 'Neuer Stream',
    'streams.list.staleOffline': 'Offline – veraltet, Stand von {stamp}',
    'streams.list.kindHeading': 'Überschrift',
    'streams.list.kindDone': 'Erledigt',
    'streams.list.kindEntry': 'Eintrag',

    // --- stream archive (ADR-40) -------------------------------------------
    'streams.archive.title': 'Archiv',
    'streams.archive.search': 'Archiv durchsuchen',
    'streams.archive.empty': 'Keine archivierten Streams.',
    'streams.archive.action': 'Archivieren',
    'streams.archive.restore': 'Wiederherstellen',
    'streams.archive.failed': 'Archivieren fehlgeschlagen.',
    'streams.archive.restoreFailed': 'Wiederherstellen fehlgeschlagen.',

    // --- open count per stream (ADR-46) -------------------------------------
    'streams.openCount.hide': 'Offene Anzahl ausblenden',
    'streams.openCount.show': 'Offene Anzahl anzeigen',
    'streams.openCount.failed': 'Ändern fehlgeschlagen.',
    'streams.openCount.toggle': 'Offene Einträge in der Übersicht anzeigen',

    // --- deleted entries (ADR-42) -------------------------------------------
    'streams.deleted.title': 'Gelöschte Einträge',
    'streams.deleted.intro':
      'Gelöschte Einträge kannst du 7 Tage lang wiederherstellen.',
    'streams.deleted.loading': 'Wird geladen …',
    'streams.deleted.loadFailed': 'Die Liste konnte nicht geladen werden.',
    'streams.deleted.retry': 'Erneut versuchen',
    'streams.deleted.empty': 'Keine gelöschten Einträge',
    'streams.deleted.byAgent': 'von einem Agenten',
    'streams.deleted.imagesOne': '{count} Bild',
    'streams.deleted.imagesOther': '{count} Bilder',
    'streams.deleted.restore': 'Wiederherstellen',
    'streams.deleted.restoreAria': 'Wiederherstellen: {text}',
    'streams.deleted.gone':
      'Der Eintrag kann nicht mehr wiederhergestellt werden.',
    'streams.deleted.restoreFailed':
      'Wiederherstellen hat nicht geklappt. Bitte erneut versuchen.',
    'streams.deleted.truncated':
      'Es werden nur die 100 zuletzt gelöschten Einträge angezeigt.',

    // --- shared short texts (folders, icons, lists) -----------------------
    'streams.noConnection': 'Keine Verbindung. Bitte später erneut versuchen.',
    'streams.deleteFailed':
      'Löschen hat nicht geklappt. Bitte erneut versuchen.',
    'streams.moveFailed':
      'Verschieben hat nicht geklappt. Bitte erneut versuchen.',
    'streams.createFailed':
      'Anlegen hat nicht geklappt. Bitte erneut versuchen.',
    'streams.onlineOnlyHint':
      'Das geht nur online, solange nichts anderes offen ist.',
    'streams.rename': 'Umbenennen',
    'streams.create': 'Anlegen',
    'streams.and': 'und',
    'streams.sharedByOwner': 'geteilt von {name}',
    'streams.sharedWithOne': 'mit 1 Person geteilt',
    'streams.sharedWithOther': 'mit {count} Personen geteilt',

    // --- cross-search ------------------------------------------------------
    'streams.search.changedRetry': 'Streamstand geändert. Bitte erneut suchen.',
    'streams.search.failed': 'Suche fehlgeschlagen.',
    'streams.search.sessionExpired': 'Sitzung abgelaufen – bitte neu anmelden.',

    // --- stream-manager ------------------------------------------------------
    'streams.manager.lockedHint':
      'Verwalten ist gesperrt, solange ein Entwurf, eine Speicherung oder eine Prüfung offen ist. Bitte zuerst abschließen.',
    'streams.manager.changeIconAria': 'Icon ändern',
    'streams.manager.renameLabel': 'Name des aktiven Streams',
    'streams.manager.newStreamLabel': 'Neuer Stream',
    'streams.manager.namePlaceholder': 'Name',
    'streams.manager.deleteConfirmQuestion':
      'Stream „{name}“ mit {count} Einträgen wirklich löschen? Der Stream verschwindet sofort aus der Anwendung. Ein Wiederherstellen ist hier nicht möglich.',
    'streams.manager.deleteMembersOne':
      '„{name}“ wird auch für {names} gelöscht. Diese Person verliert sofort den Zugriff.',
    'streams.manager.deleteMembersOther':
      '„{name}“ wird auch für {names} gelöscht. Sie verlieren sofort den Zugriff.',
    'streams.manager.deleteForever': 'Endgültig löschen',
    'streams.manager.deleteStreamEllipsis': 'Stream löschen …',
    'streams.manager.reloadList': 'Streamliste neu laden',
    'streams.manager.editTitle': 'Stream bearbeiten',
    'streams.manager.createdNotInFolder':
      'Stream angelegt, aber nicht im Ordner einsortiert. Bitte per Menü verschieben.',
    'streams.manager.createdOfflineNotInFolder':
      'Stream angelegt, aber ohne Verbindung nicht im Ordner einsortiert. Bitte per Menü verschieben.',

    // --- stream-nav ------------------------------------------------------
    'streams.nav.lockedNotice':
      'Zurück erst möglich, wenn Entwurf und Speicherung abgeschlossen sind.',
    'streams.nav.entryGone': 'Eintrag nicht mehr verfügbar.',

    // --- stream-admin ------------------------------------------------------
    'streams.admin.sessionExpired':
      'Sitzung abgelaufen. Bitte erneut anmelden.',
    'streams.admin.actionNotAllowed':
      '{action} nicht möglich oder nicht erlaubt.',
    'streams.admin.actionCreate': 'Anlegen',
    'streams.admin.actionRename': 'Umbenennen',
    'streams.admin.actionDelete': 'Löschen',
    'streams.admin.nameInvalid':
      'Name: 1–80 Zeichen, einzeilig, ohne Sonderzeichen.',
    'streams.admin.creating': 'Stream wird angelegt …',
    'streams.admin.created': 'Stream angelegt.',
    'streams.admin.notCreated': 'Stream wurde nicht angelegt.',
    'streams.admin.createUnclear':
      'Ausgang unklar. Nicht erneut senden; Streamliste neu laden und prüfen.',
    'streams.admin.renaming': 'Stream wird umbenannt …',
    'streams.admin.renamed': 'Umbenannt.',
    'streams.admin.renameUnclear':
      'Ausgang unklar. Umbenennen ist wiederholbar; Liste neu laden und prüfen.',
    'streams.admin.notRenamed': 'Nicht umbenannt.',
    'streams.admin.imageOpsOpen':
      'In diesem Stream sind noch Bildvorgänge oder lokale Bildauswahlen offen. Bitte zuerst klären oder bewusst verwerfen.',
    'streams.admin.notLoadedYet':
      'Stand noch nicht geladen. Bitte kurz warten.',
    'streams.admin.reloadedSinceConfirm':
      'Der Stand wurde seit der Bestätigung neu geladen. Bitte erneut bestätigen.',
    'streams.admin.deleting': 'Stream wird gelöscht …',
    'streams.admin.deleted': 'Stream gelöscht.',
    'streams.admin.changedReloaded':
      'Der Stream hat sich geändert. Aktueller Stand geladen; bitte erneut bestätigen.',
    'streams.admin.deleteNotAllowedReload':
      'Löschen nicht erlaubt oder Stream existiert nicht mehr. Liste wird neu geladen.',
    'streams.admin.notDeleted': 'Stream wurde nicht gelöscht.',
    'streams.admin.deleteUnclear':
      'Ausgang unklar. Streamliste neu laden und prüfen, ob der Stream noch existiert.',
    'streams.admin.listRefreshed': 'Streamliste aktualisiert.',
    'streams.admin.listLoadFailed': 'Streamliste konnte nicht geladen werden.',

    // --- folder-move-dialog ------------------------------------------------
    'streams.folderMove.dialogAria': 'In Ordner verschieben: {name}',
    'streams.folderMove.title': 'In Ordner verschieben',
    'streams.folderMove.noFolder': 'Ohne Ordner',
    'streams.folderMove.noFolderAriaSelected':
      'Ohne Ordner (aktuell ausgewählt)',
    'streams.folderMove.newFolderEllipsis': 'Neuer Ordner …',
    'streams.folderMove.newFolderNameLabel': 'Name des neuen Ordners',
    'streams.folderMove.createAndMove': 'Anlegen und verschieben',

    // --- folder-name-dialog -------------------------------------------------
    'streams.folderName.nameLabel': 'Name',
    'streams.folderName.deleteFolder': 'Ordner löschen',
    'streams.folderName.renameTitle': 'Ordner umbenennen',
    'streams.folderName.createTitle': 'Neuer Ordner',
    'streams.folderName.renameFailed':
      'Umbenennen hat nicht geklappt. Bitte erneut versuchen.',

    // --- stream-icon-dialog --------------------------------------------------
    'streams.icon.title': 'Icon',
    'streams.icon.removeImageAria': 'Bild entfernen',
    'streams.icon.removeEmojiAria': 'Emoji entfernen',
    'streams.icon.pickEmoji': 'Emoji wählen',
    'streams.icon.pickPhoto': 'Foto wählen',
    'streams.icon.pickerUnavailable':
      'Die Emoji-Auswahl ist gerade nicht verfügbar.',
    'streams.icon.colorLegend': 'Farbe',
    'streams.icon.remove': 'Entfernen',
    'streams.icon.apply': 'Übernehmen',
    'streams.icon.colorGray': 'Grau',
    'streams.icon.colorRed': 'Rot',
    'streams.icon.colorOrange': 'Orange',
    'streams.icon.colorYellow': 'Gelb',
    'streams.icon.colorGreen': 'Grün',
    'streams.icon.colorTeal': 'Türkis',
    'streams.icon.colorBlue': 'Blau',
    'streams.icon.colorPurple': 'Lila',
    'streams.icon.forbidden': 'Nur der Eigentümer kann das Icon ändern.',
    'streams.icon.tooLarge': 'Das Bild ist zu groß.',
    'streams.icon.unsupportedFormat':
      'Dieses Dateiformat wird nicht unterstützt.',
    'streams.icon.quota':
      'Der Speicherplatz für Bilder ist voll. Die Bilder wurden nicht gespeichert.',
    'streams.icon.conflict':
      'Die Bilder konnten nicht gespeichert werden. Bitte erneut speichern.',
    'streams.icon.genericFailed':
      'Das hat nicht geklappt. Bitte später erneut versuchen.',
    'streams.icon.prepareFailed': 'Bild konnte nicht vorbereitet werden.',

    // --- item-transfer-dialog ------------------------------------------------
    'streams.transfer.title': 'Verschieben',
    'streams.transfer.closeAria': 'Verschieben schließen',
    'streams.transfer.countOf': '{count} aus „{name}“',
    'streams.transfer.countRecovery': 'Früheres Verschieben',
    'streams.transfer.entryOne': '1 Eintrag',
    'streams.transfer.entryOther': '{count} Einträge',
    'streams.transfer.filterStreamsSr': 'Streams nach Namen filtern',
    'streams.transfer.searchPlaceholder': 'Stream suchen',
    'streams.transfer.chosenCount': '{count} ausgewählt',
    'streams.transfer.hiddenCount': '({count} ausgeblendet)',
    'streams.transfer.reset': 'Zurücksetzen',
    'streams.transfer.targetsAria': 'Ziel-Streams',
    'streams.transfer.sourceBadge': 'Quelle',
    'streams.transfer.sharedBadge': 'geteilt',
    'streams.transfer.noMatch': 'Kein Stream passt zu „{query}“.',
    'streams.transfer.tooMany':
      'Zu viele Einträge oder Ziele für ein Verschieben. Bitte weniger auswählen.',
    'streams.transfer.continue': 'Weiter',
    'streams.transfer.resolveAction': 'Ausgang klären',
    'streams.transfer.reload': 'Neu laden',
    'streams.transfer.done': 'Fertig',
    'streams.transfer.pleaseWait': 'Bitte warten …',
    'streams.transfer.pendingUnclear': 'Verschieben: Ausgang unklar',
    'streams.transfer.clarify': 'Klären',
    'streams.transfer.liveShownChosen':
      '{shown} Streams angezeigt, {chosen} ausgewählt',
    'streams.transfer.pleaseConfirm': 'Bitte bestätigen',

    // --- item-transfer-model -------------------------------------------------
    'streams.transfer.onlyListItems': 'Nur Listeneinträge auswählen',
    'streams.transfer.needsConnection':
      'Offline: Verschieben braucht eine Verbindung',
    'streams.transfer.finishRunningMove':
      'Erst das laufende Verschieben abschließen',
    'streams.transfer.finishOpenEdit': 'Erst die offene Änderung abschließen',
    'streams.transfer.letQueueSend': 'Erst die Warteschlange senden lassen',
    'streams.transfer.waitForUndo': 'Erst die Rückgängig-Frist abwarten',
    'streams.transfer.summaryMoveToEnd': '{items} {verb} in „{name}“ ans Ende.',
    'streams.transfer.summaryDisappear':
      '{items} {verb} aus „{name}“, sobald alles übertragen ist.',
    'streams.transfer.summaryMoveVerbOne': 'wandert',
    'streams.transfer.summaryMoveVerbOther': 'wandern',
    'streams.transfer.summaryDisappearVerbOne': 'verschwindet',
    'streams.transfer.summaryDisappearVerbOther': 'verschwinden',
    'streams.transfer.summaryCopies':
      'Jeder weitere Stream bekommt eigene Kopien am Ende: {names}.',
    'streams.transfer.summaryImageQuota':
      'Bildkopien zählen zu deinem Bildkontingent.',
    'streams.transfer.summaryRemindersPerStream':
      'Erinnerungen gelten je Stream: Wer in mehreren Ziel-Streams ist, kann mehrere Benachrichtigungen bekommen.',

    // --- item-transfer-state --------------------------------------------------
    'streams.transfer.confirmedCleanup':
      'Serverausgang bestätigt. Lokalen Speicher noch bereinigen: Klären.',
    'streams.transfer.unclearEarlier':
      'Ausgang eines früheren Verschiebens unklar. Bitte klären; nichts wird erneut gesendet.',
    'streams.transfer.recoveryUnreachable':
      'Wiederherstellungsspeicher nicht erreichbar. Später erneut klären.',
    'streams.transfer.needsFreshLoad':
      'Verschieben braucht einen frisch geladenen Stream. Bitte neu laden.',
    'streams.transfer.loadingStreams': 'Streams werden geladen …',
    'streams.transfer.loadStreamsFailed':
      'Streams konnten nicht geladen werden.',
    'streams.transfer.preparing': 'Vorbereiten …',
    'streams.transfer.needsSecureStorage':
      'Verschieben braucht sicheren lokalen Speicher. Bitte Speicherzugriff prüfen und erneut versuchen.',
    'streams.transfer.prepareInterrupted':
      'Vorbereitung unterbrochen. Nichts verschoben.',
    'streams.transfer.running': 'Verschieben läuft …',
    'streams.transfer.notMoved': 'Nicht verschoben.',
    'streams.transfer.unclearNoAnswer':
      'Ausgang unklar: Die Antwort kam nicht an. Nichts wird automatisch wiederholt.',
    'streams.transfer.resolving': 'Ausgang wird geklärt …',
    'streams.transfer.unclearNoAccess':
      'Ausgang unklar: Kein Zugriff mehr auf den Quell-Stream.',
    'streams.transfer.stillUnclear':
      'Ausgang weiter unklar. Später erneut klären.',
    'streams.transfer.imagesBlock':
      'Offene Bildauswahl oder Bildvorgänge in Quelle oder Ziel zuerst abschließen oder klären.',
    'streams.transfer.sessionExpiredNotMoved':
      'Sitzung abgelaufen. Nichts verschoben.',
    'streams.transfer.quotaExceeded':
      'Dein Bildkontingent reicht für die Bildkopien nicht. Nichts verschoben.',
    'streams.transfer.staleChanged':
      'Inzwischen geändert. Nichts verschoben. Bitte neu laden und erneut bestätigen.',
    'streams.transfer.noWriteAccess':
      'Kein Schreibzugriff mehr auf Quelle oder Ziel. Nichts verschoben.',
    'streams.transfer.tooManyNotMoved':
      'Zu viele Einträge oder Ziele für ein Verschieben. Nichts verschoben.',
    'streams.transfer.imageStoreUnreachable':
      'Bildspeicher nicht erreichbar. Nichts verschoben.',
    'streams.transfer.unreadableSuffix': '{fallback} (Antwort unlesbar)',
    'streams.transfer.abortNotConfirmed':
      'Ausgang weiter unklar: Abbruch nicht bestätigt. Später erneut klären.',
    'streams.transfer.confirmedNotCleaned':
      'Serverausgang bestätigt. Lokaler Speicher konnte nicht bereinigt werden. Bitte erneut klären.',
    'streams.transfer.movedConfirmed': 'Verschoben – vom Server bestätigt.',
    'streams.transfer.cancelledNotMoved': 'Abgebrochen. Nichts verschoben.',
  },
  {
    // --- stream-list -----------------------------------------------------
    'streams.list.title': 'Streams',
    'streams.list.openCount': '{count} open',
    'streams.background.title': 'Background',
    'streams.background.hint': 'Only for you on this device',
    'streams.background.ruhig': 'Plain',
    'streams.background.verlauf': 'Gradient',
    'streams.background.punkte': 'Dots',
    'streams.background.wellen': 'Waves',
    'streams.background.linien': 'Lines',
    'streams.background.blaetter': 'Leaves',
    'streams.background.sterne': 'Stars',
    'streams.list.exitFolder': 'Leave folder',
    'streams.list.renameFolderAria': 'Rename folder: {name}',
    'streams.list.searchInFolderSr': 'Search streams in {name}',
    'streams.list.searchAll': 'Search streams and entries',
    'streams.list.searchInFolderPlaceholder': 'Search in {name}',
    'streams.list.streamsAria': 'Streams',
    'streams.list.emptyFolder': 'No streams in this folder.',
    'streams.list.folderCountOne': '{count} stream',
    'streams.list.folderCountOther': '{count} streams',
    'streams.list.folderMenuAria': 'Menu for folder {name}',
    'streams.list.folderActionsAria': 'Actions for folder {name}',
    'streams.list.pin': 'Pin',
    'streams.list.unpin': 'Unpin',
    'streams.list.pinned': 'pinned',
    'streams.list.unpinAria': 'Unpin {name}',
    'streams.list.pinLimit':
      '5 streams are already pinned here. Unpin one first.',
    'streams.list.pinFailed': 'Pinning failed.',
    'streams.list.unpinFailed': 'Unpinning failed.',
    'streams.list.streamOptionsAria': 'Options for {name}',
    'streams.list.streamActionsAria': 'Actions for {name}',
    'streams.list.moveToFolderEllipsis': 'Move to folder …',
    'streams.list.inEntries': 'In entries',
    'streams.list.searching': 'Searching …',
    'streams.list.hits': '{count} hits',
    'streams.list.noHits': 'No hits.',
    'streams.list.offlineNoCache':
      "Offline: entries aren't stored on this device. Searching entries needs a connection again.",
    'streams.list.hitsAria': 'Hits in entries',
    'streams.list.missingOne':
      "{count} stream isn't stored offline and wasn't searched.",
    'streams.list.missingOther':
      "{count} streams aren't stored offline and weren't searched.",
    'streams.list.moreHits': 'More hits – try a more specific search.',
    'streams.list.newFolderAria': 'New folder',
    'streams.list.newStreamAria': 'New stream',
    'streams.list.staleOffline': 'Offline – outdated, as of {stamp}',
    'streams.list.kindHeading': 'Heading',
    'streams.list.kindDone': 'Done',
    'streams.list.kindEntry': 'Entry',

    'streams.archive.title': 'Archive',
    'streams.archive.search': 'Search archive',
    'streams.archive.empty': 'No archived streams.',
    'streams.archive.action': 'Archive',
    'streams.archive.restore': 'Restore',
    'streams.archive.failed': 'Archiving failed.',
    'streams.archive.restoreFailed': 'Restoring failed.',

    // --- open count per stream (ADR-46) -------------------------------------
    'streams.openCount.hide': 'Hide open count',
    'streams.openCount.show': 'Show open count',
    'streams.openCount.failed': 'Changing failed.',
    'streams.openCount.toggle': 'Show open entries in the overview',

    // --- deleted entries (ADR-42) -------------------------------------------
    'streams.deleted.title': 'Deleted entries',
    'streams.deleted.intro': 'You can restore deleted entries for 7 days.',
    'streams.deleted.loading': 'Loading …',
    'streams.deleted.loadFailed': "The list couldn't be loaded.",
    'streams.deleted.retry': 'Try again',
    'streams.deleted.empty': 'No deleted entries',
    'streams.deleted.byAgent': 'by an agent',
    'streams.deleted.imagesOne': '{count} image',
    'streams.deleted.imagesOther': '{count} images',
    'streams.deleted.restore': 'Restore',
    'streams.deleted.restoreAria': 'Restore: {text}',
    'streams.deleted.gone': 'This entry can no longer be restored.',
    'streams.deleted.restoreFailed': "Restoring didn't work. Please try again.",
    'streams.deleted.truncated':
      'Only the 100 most recently deleted entries are shown.',

    // --- shared short texts (folders, icons, lists) -----------------------
    'streams.noConnection': 'No connection. Please try again later.',
    'streams.deleteFailed': "Delete didn't work. Please try again.",
    'streams.moveFailed': "Move didn't work. Please try again.",
    'streams.createFailed': "Create didn't work. Please try again.",
    'streams.onlineOnlyHint':
      'This only works online, as long as nothing else is open.',
    'streams.rename': 'Rename',
    'streams.create': 'Create',
    'streams.and': 'and',
    'streams.sharedByOwner': 'Shared by {name}',
    'streams.sharedWithOne': 'Shared with 1 person',
    'streams.sharedWithOther': 'Shared with {count} people',

    // --- cross-search ------------------------------------------------------
    'streams.search.changedRetry': 'Streams changed. Please search again.',
    'streams.search.failed': 'Search failed.',
    'streams.search.sessionExpired': 'Session expired – please sign in again.',

    // --- stream-manager ------------------------------------------------------
    'streams.manager.lockedHint':
      'Managing is locked while a draft, a save or a check is open. Please finish that first.',
    'streams.manager.changeIconAria': 'Change icon',
    'streams.manager.renameLabel': 'Name of the active stream',
    'streams.manager.newStreamLabel': 'New stream',
    'streams.manager.namePlaceholder': 'Name',
    'streams.manager.deleteConfirmQuestion':
      'Really delete stream "{name}" with {count} entries? The stream disappears from the app immediately. It can\'t be restored from here.',
    'streams.manager.deleteMembersOne':
      '"{name}" is also deleted for {names}. This person loses access immediately.',
    'streams.manager.deleteMembersOther':
      '"{name}" is also deleted for {names}. They lose access immediately.',
    'streams.manager.deleteForever': 'Delete permanently',
    'streams.manager.deleteStreamEllipsis': 'Delete stream …',
    'streams.manager.reloadList': 'Reload stream list',
    'streams.manager.editTitle': 'Edit stream',
    'streams.manager.createdNotInFolder':
      'Stream created, but not placed in a folder. Please move it via the menu.',
    'streams.manager.createdOfflineNotInFolder':
      'Stream created, but not placed in a folder without a connection. Please move it via the menu.',

    // --- stream-nav ------------------------------------------------------
    'streams.nav.lockedNotice':
      "Back isn't possible until the draft and save are finished.",
    'streams.nav.entryGone': 'Entry no longer available.',

    // --- stream-admin ------------------------------------------------------
    'streams.admin.sessionExpired': 'Session expired. Please sign in again.',
    'streams.admin.actionNotAllowed': "{action} isn't possible or allowed.",
    'streams.admin.actionCreate': 'Create',
    'streams.admin.actionRename': 'Rename',
    'streams.admin.actionDelete': 'Delete',
    'streams.admin.nameInvalid':
      'Name: 1–80 characters, one line, no special characters.',
    'streams.admin.creating': 'Creating stream …',
    'streams.admin.created': 'Stream created.',
    'streams.admin.notCreated': "Stream wasn't created.",
    'streams.admin.createUnclear':
      "Outcome unclear. Don't resend; reload the stream list and check.",
    'streams.admin.renaming': 'Renaming stream …',
    'streams.admin.renamed': 'Renamed.',
    'streams.admin.renameUnclear':
      'Outcome unclear. Renaming can be repeated; reload the list and check.',
    'streams.admin.notRenamed': 'Not renamed.',
    'streams.admin.imageOpsOpen':
      'This stream still has open image operations or local image choices. Please resolve or discard them first.',
    'streams.admin.notLoadedYet': 'Not loaded yet. Please wait a moment.',
    'streams.admin.reloadedSinceConfirm':
      'The state was reloaded since the confirmation. Please confirm again.',
    'streams.admin.deleting': 'Deleting stream …',
    'streams.admin.deleted': 'Stream deleted.',
    'streams.admin.changedReloaded':
      'The stream has changed. Current state loaded; please confirm again.',
    'streams.admin.deleteNotAllowedReload':
      'Delete not allowed or the stream no longer exists. Reloading the list.',
    'streams.admin.notDeleted': "Stream wasn't deleted.",
    'streams.admin.deleteUnclear':
      'Outcome unclear. Reload the stream list and check whether the stream still exists.',
    'streams.admin.listRefreshed': 'Stream list updated.',
    'streams.admin.listLoadFailed': "Stream list couldn't be loaded.",

    // --- folder-move-dialog ------------------------------------------------
    'streams.folderMove.dialogAria': 'Move to folder: {name}',
    'streams.folderMove.title': 'Move to folder',
    'streams.folderMove.noFolder': 'No folder',
    'streams.folderMove.noFolderAriaSelected': 'No folder (currently selected)',
    'streams.folderMove.newFolderEllipsis': 'New folder …',
    'streams.folderMove.newFolderNameLabel': 'Name of the new folder',
    'streams.folderMove.createAndMove': 'Create and move',

    // --- folder-name-dialog -------------------------------------------------
    'streams.folderName.nameLabel': 'Name',
    'streams.folderName.deleteFolder': 'Delete folder',
    'streams.folderName.renameTitle': 'Rename folder',
    'streams.folderName.createTitle': 'New folder',
    'streams.folderName.renameFailed': "Rename didn't work. Please try again.",

    // --- stream-icon-dialog --------------------------------------------------
    'streams.icon.title': 'Icon',
    'streams.icon.removeImageAria': 'Remove image',
    'streams.icon.removeEmojiAria': 'Remove emoji',
    'streams.icon.pickEmoji': 'Choose emoji',
    'streams.icon.pickPhoto': 'Choose photo',
    'streams.icon.pickerUnavailable':
      "The emoji picker isn't available right now.",
    'streams.icon.colorLegend': 'Colour',
    'streams.icon.remove': 'Remove',
    'streams.icon.apply': 'Apply',
    'streams.icon.colorGray': 'Gray',
    'streams.icon.colorRed': 'Red',
    'streams.icon.colorOrange': 'Orange',
    'streams.icon.colorYellow': 'Yellow',
    'streams.icon.colorGreen': 'Green',
    'streams.icon.colorTeal': 'Teal',
    'streams.icon.colorBlue': 'Blue',
    'streams.icon.colorPurple': 'Purple',
    'streams.icon.forbidden': 'Only the owner can change the icon.',
    'streams.icon.tooLarge': 'The image is too large.',
    'streams.icon.unsupportedFormat': "This file format isn't supported.",
    'streams.icon.quota': "Image storage is full. The images weren't saved.",
    'streams.icon.conflict': "The images couldn't be saved. Please save again.",
    'streams.icon.genericFailed': "That didn't work. Please try again later.",
    'streams.icon.prepareFailed': "The image couldn't be prepared.",

    // --- item-transfer-dialog ------------------------------------------------
    'streams.transfer.title': 'Move',
    'streams.transfer.closeAria': 'Close move',
    'streams.transfer.countOf': '{count} from "{name}"',
    'streams.transfer.countRecovery': 'Earlier move',
    'streams.transfer.entryOne': '1 entry',
    'streams.transfer.entryOther': '{count} entries',
    'streams.transfer.filterStreamsSr': 'Filter streams by name',
    'streams.transfer.searchPlaceholder': 'Search stream',
    'streams.transfer.chosenCount': '{count} selected',
    'streams.transfer.hiddenCount': '({count} hidden)',
    'streams.transfer.reset': 'Reset',
    'streams.transfer.targetsAria': 'Target streams',
    'streams.transfer.sourceBadge': 'Source',
    'streams.transfer.sharedBadge': 'shared',
    'streams.transfer.noMatch': 'No stream matches "{query}".',
    'streams.transfer.tooMany':
      'Too many entries or targets for one move. Please choose fewer.',
    'streams.transfer.continue': 'Continue',
    'streams.transfer.resolveAction': 'Resolve outcome',
    'streams.transfer.reload': 'Reload',
    'streams.transfer.done': 'Done',
    'streams.transfer.pleaseWait': 'Please wait …',
    'streams.transfer.pendingUnclear': 'Move: outcome unclear',
    'streams.transfer.clarify': 'Resolve',
    'streams.transfer.liveShownChosen':
      '{shown} streams shown, {chosen} selected',
    'streams.transfer.pleaseConfirm': 'Please confirm',

    // --- item-transfer-model -------------------------------------------------
    'streams.transfer.onlyListItems': 'Select list items only',
    'streams.transfer.needsConnection': 'Offline: moving needs a connection',
    'streams.transfer.finishRunningMove': 'Finish the move in progress first',
    'streams.transfer.finishOpenEdit': 'Finish the open edit first',
    'streams.transfer.letQueueSend': 'Let the queue send first',
    'streams.transfer.waitForUndo': 'Wait for the undo window first',
    'streams.transfer.summaryMoveToEnd':
      '{items} {verb} to the end of "{name}".',
    'streams.transfer.summaryDisappear':
      '{items} {verb} from "{name}" once everything is transferred.',
    'streams.transfer.summaryMoveVerbOne': 'will move',
    'streams.transfer.summaryMoveVerbOther': 'will move',
    'streams.transfer.summaryDisappearVerbOne': 'will disappear',
    'streams.transfer.summaryDisappearVerbOther': 'will disappear',
    'streams.transfer.summaryCopies':
      'Every other stream gets its own copies at the end: {names}.',
    'streams.transfer.summaryImageQuota':
      'Image copies count toward your image quota.',
    'streams.transfer.summaryRemindersPerStream':
      'Reminders apply per stream: being in several target streams can mean several notifications.',

    // --- item-transfer-state --------------------------------------------------
    'streams.transfer.confirmedCleanup':
      'Server outcome confirmed. Local storage still needs cleanup: Resolve.',
    'streams.transfer.unclearEarlier':
      'Outcome of an earlier move is unclear. Please resolve it; nothing will be sent again.',
    'streams.transfer.recoveryUnreachable':
      "Recovery storage isn't reachable. Try resolving again later.",
    'streams.transfer.needsFreshLoad':
      'Moving needs a freshly loaded stream. Please reload.',
    'streams.transfer.loadingStreams': 'Loading streams …',
    'streams.transfer.loadStreamsFailed': "Streams couldn't be loaded.",
    'streams.transfer.preparing': 'Preparing …',
    'streams.transfer.needsSecureStorage':
      'Moving needs secure local storage. Please check storage access and try again.',
    'streams.transfer.prepareInterrupted':
      'Preparation interrupted. Nothing moved.',
    'streams.transfer.running': 'Moving …',
    'streams.transfer.notMoved': 'Not moved.',
    'streams.transfer.unclearNoAnswer':
      "Outcome unclear: the answer didn't arrive. Nothing is retried automatically.",
    'streams.transfer.resolving': 'Resolving outcome …',
    'streams.transfer.unclearNoAccess':
      'Outcome unclear: no more access to the source stream.',
    'streams.transfer.stillUnclear':
      'Outcome still unclear. Try resolving again later.',
    'streams.transfer.imagesBlock':
      'Finish or resolve open image choices or image operations in the source or target first.',
    'streams.transfer.sessionExpiredNotMoved':
      'Session expired. Nothing moved.',
    'streams.transfer.quotaExceeded':
      "Your image quota isn't enough for the image copies. Nothing moved.",
    'streams.transfer.staleChanged':
      'Changed in the meantime. Nothing moved. Please reload and confirm again.',
    'streams.transfer.noWriteAccess':
      'No more write access to the source or target. Nothing moved.',
    'streams.transfer.tooManyNotMoved':
      'Too many entries or targets for one move. Nothing moved.',
    'streams.transfer.imageStoreUnreachable':
      "Image storage isn't reachable. Nothing moved.",
    'streams.transfer.unreadableSuffix': '{fallback} (answer unreadable)',
    'streams.transfer.abortNotConfirmed':
      'Outcome still unclear: cancellation not confirmed. Try resolving again later.',
    'streams.transfer.confirmedNotCleaned':
      "Server outcome confirmed. Local storage couldn't be cleaned up. Please resolve again.",
    'streams.transfer.movedConfirmed': 'Moved – confirmed by the server.',
    'streams.transfer.cancelledNotMoved': 'Cancelled. Nothing moved.',
  },
);
