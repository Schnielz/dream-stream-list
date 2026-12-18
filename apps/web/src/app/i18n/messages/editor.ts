import { defineMessages } from '../messages';

/**
 * #352 (ADR-39 §4): entry editor texts (composer, entry rows, edit dialog,
 * images, due/reminder). German stays byte-identical with the existing UI.
 */
export const editor = defineMessages(
  {
    'editor.imageOfTotalOpenPicker':
      'Bild {index} von {total} – Auswahl öffnen',
    'editor.imageRemove': 'Bild entfernen',
    'editor.imagesSelected': 'Ausgewählte Bilder',
    'editor.imagesSelectedUnsaved':
      'Ausgewählte Bilder, noch nicht gespeichert',
    'editor.openImageFor': 'Bild zu {text} öffnen',
    'editor.previewLoading': 'Vorschau wird geladen …',
    'editor.previewRetry': 'Vorschau erneut laden',
    'editor.saveImages': 'Bilder speichern',
    'editor.imagePickerLoadFailed':
      'Bildauswahl konnte nicht geladen werden. Bitte App aktualisieren.',
    'editor.imageViewerLoadFailed':
      'Bildansicht konnte nicht geladen werden. Bitte App aktualisieren.',
    'editor.imagesStillOpen':
      'An diesem Eintrag sind noch Bilder offen. Bitte zuerst speichern oder verwerfen.',
    'editor.imageOverviewUnavailable': 'Bildübersicht gerade nicht verfügbar.',
    'editor.imageViewerDialog': 'Bildansicht',
    'editor.imageViewerClose': 'Bildansicht schließen',
    'editor.imageLoading': 'Bild wird geladen …',
    'editor.imagePrevious': 'Vorheriges Bild',
    'editor.imageNext': 'Nächstes Bild',
    'editor.imagePosition': 'Bild {position} von {total}',
    'editor.imageReload': 'Bild erneut laden',
    'editor.imageUncertainSaved':
      'Unklar, ob das gespeichert wurde. Bitte Ansicht schließen und „Ergebnis aufklären“ tippen.',
    'editor.maxFourImagesPerEntry': 'Höchstens vier Bilder je Eintrag.',
    'editor.tooManyOpenImages':
      'Gerade sind zu viele Bilder offen. Bitte zuerst offene Bilder speichern oder verwerfen, dann diese Datei noch einmal auswählen.',
    'editor.imagePickerNeedsSession':
      'Bildauswahl benötigt eine bestätigte Sitzung.',
    'editor.tooManyOpenOperations':
      '16 Bildvorgänge sind noch offen. Bitte zuerst einen Vorgang klären oder bewusst verwerfen. Deine Auswahl bleibt erhalten.',
    'editor.imagesTransferring': 'Bilder werden übertragen …',
    'editor.sessionLostImagesKept':
      'Du bist abgemeldet oder hast keinen Zugriff mehr auf diesen Stream. Die Bilder bleiben hier, bis du sie verwirfst.',
    'editor.notAllImagesArrived':
      'Nicht alle Bilder sind angekommen. Bitte erneut versuchen.',
    'editor.streamLoadFailed': 'Der Stream konnte gerade nicht geladen werden.',
    'editor.streamResetReselect':
      'Der Stream wurde inzwischen zurückgesetzt. Bitte die Bilder verwerfen und neu auswählen.',
    'editor.entryGone': 'Diesen Eintrag gibt es nicht mehr.',
    'editor.entryUnavailable': 'Eintrag nicht verfügbar',
    'editor.entryChangedRecheck':
      'Der Eintrag wurde inzwischen geändert. Bitte prüfen und dann „Erneut speichern“ tippen.',
    'editor.entrySaving': 'Eintrag wird gespeichert …',
    'editor.imagesUncertainSaved':
      'Unklar, ob die Bilder gespeichert wurden. Bitte „Ergebnis aufklären“ tippen.',
    'editor.imagesUncertainArrived':
      'Unklar, ob die Bilder angekommen sind. Bitte „Uploads prüfen“ tippen.',
    'editor.imagesSaveFailedStorage':
      'Die Bilder konnten nicht gespeichert werden. Vielleicht ist dein Speicherplatz voll. Bitte erneut speichern.',
    'editor.imageTooLarge': 'Das Bild ist zu groß.',
    'editor.imageFormatUnsupported':
      'Dieses Dateiformat wird nicht unterstützt.',
    'editor.imageUnusable':
      'Das Bild kann nicht verwendet werden. Bitte ein anderes wählen.',
    'editor.tooManyImagesAtOnce':
      'Gerade zu viele Bilder auf einmal. Bitte später erneut speichern.',
    'editor.imagesSaveFailed':
      'Die Bilder wurden nicht gespeichert. Bitte erneut speichern.',
    'editor.imagesSaveFailedRecheck':
      'Die Bilder wurden nicht gespeichert. Bitte prüfen und erneut speichern.',
    'editor.actionFailedRetryLater':
      'Das hat gerade nicht geklappt. Bitte später erneut versuchen.',
    'editor.reviewBeforeResave':
      'Aktueller Eintrag – vor erneutem Speichern prüfen',
    'editor.clarifyResult': 'Ergebnis aufklären',
    'editor.checkUploads': 'Uploads prüfen',
    'editor.resend': 'Erneut senden',
    'editor.resave': 'Erneut speichern',
    'editor.discard': 'Verwerfen',
    'editor.imagesAttaching': 'Bilder werden angehängt',
    'editor.entryWithImagesSaving': 'Eintrag mit Bildern wird gespeichert',
    'editor.discardImagesConfirm':
      'Diese Bilder verwerfen? Falls das Speichern unklar war, kann der Eintrag schon gespeichert sein.',
    'editor.openLink': 'Link öffnen: {title} ({href})',
    'editor.linkPreviewLoading': 'Vorschau wird geladen …',
    'editor.openLinkPlain': 'Link öffnen: {href}',
    'editor.imagePickerDialog': 'Bildauswahl',
    'editor.imagePickerTitle': 'Bilder auswählen',
    'editor.imagePickerClose': 'Bildauswahl schließen',
    'editor.imagesSelectedCount': '{count} / {available} Bilder ausgewählt',
    'editor.gallery': 'Galerie',
    'editor.takePhoto': 'Foto aufnehmen',
    'editor.imagePreviewAlt': 'Bildvorschau',
    'editor.confirmSave': 'Speichern',
    'editor.confirmApply': 'Übernehmen',
    'editor.maxFourImagesPickFewer':
      'Höchstens vier Bilder je Eintrag. Bitte weniger auswählen.',
    'editor.imagesPreparing': 'Bilder werden vorbereitet …',
    'editor.imagePickerUnavailable': 'Bildauswahl nicht verfügbar.',
    'editor.imagePrepareFailed': 'Bild konnte nicht vorbereitet werden.',
    'editor.imagesStillPreparing':
      'Bilder werden noch vorbereitet. Die Auswahl bleibt erhalten.',
  },
  {
    'editor.imageOfTotalOpenPicker': 'Image {index} of {total} – open picker',
    'editor.imageRemove': 'Remove image',
    'editor.imagesSelected': 'Selected images',
    'editor.imagesSelectedUnsaved': 'Selected images, not saved yet',
    'editor.openImageFor': 'Open image for {text}',
    'editor.previewLoading': 'Loading preview…',
    'editor.previewRetry': 'Reload preview',
    'editor.saveImages': 'Save images',
    'editor.imagePickerLoadFailed':
      "Image picker couldn't load. Please refresh the app.",
    'editor.imageViewerLoadFailed':
      "Image viewer couldn't load. Please refresh the app.",
    'editor.imagesStillOpen':
      'This entry still has open images. Please save or discard them first.',
    'editor.imageOverviewUnavailable': 'Image overview currently unavailable.',
    'editor.imageViewerDialog': 'Image view',
    'editor.imageViewerClose': 'Close image view',
    'editor.imageLoading': 'Loading image…',
    'editor.imagePrevious': 'Previous image',
    'editor.imageNext': 'Next image',
    'editor.imagePosition': 'Image {position} of {total}',
    'editor.imageReload': 'Reload image',
    'editor.imageUncertainSaved':
      'Not sure if that was saved. Please close this view and tap "Clarify result".',
    'editor.maxFourImagesPerEntry': 'At most four images per entry.',
    'editor.tooManyOpenImages':
      'Too many images are open right now. Please save or discard the open images first, then choose this file again.',
    'editor.imagePickerNeedsSession':
      'Choosing images needs a confirmed session.',
    'editor.tooManyOpenOperations':
      '16 image operations are still open. Please clear or deliberately discard one first. Your selection is kept.',
    'editor.imagesTransferring': 'Images are being transferred…',
    'editor.sessionLostImagesKept':
      "You're signed out or no longer have access to this stream. The images stay here until you discard them.",
    'editor.notAllImagesArrived': 'Not all images arrived. Please try again.',
    'editor.streamLoadFailed': "The stream couldn't be loaded right now.",
    'editor.streamResetReselect':
      'The stream has been reset meanwhile. Please discard the images and choose them again.',
    'editor.entryGone': 'This entry no longer exists.',
    'editor.entryUnavailable': 'Entry unavailable',
    'editor.entryChangedRecheck':
      'The entry has changed meanwhile. Please check it, then tap "Save again".',
    'editor.entrySaving': 'Entry is being saved…',
    'editor.imagesUncertainSaved':
      'Not sure if the images were saved. Please tap "Clarify result".',
    'editor.imagesUncertainArrived':
      'Not sure if the images arrived. Please tap "Check uploads".',
    'editor.imagesSaveFailedStorage':
      "The images couldn't be saved. Maybe your storage is full. Please save again.",
    'editor.imageTooLarge': 'The image is too large.',
    'editor.imageFormatUnsupported': 'This file format is not supported.',
    'editor.imageUnusable':
      "This image can't be used. Please choose a different one.",
    'editor.tooManyImagesAtOnce':
      'Too many images at once right now. Please save again later.',
    'editor.imagesSaveFailed': "The images weren't saved. Please save again.",
    'editor.imagesSaveFailedRecheck':
      "The images weren't saved. Please check and save again.",
    'editor.actionFailedRetryLater':
      "That didn't work just now. Please try again later.",
    'editor.reviewBeforeResave': 'Current entry – check before saving again',
    'editor.clarifyResult': 'Clarify result',
    'editor.checkUploads': 'Check uploads',
    'editor.resend': 'Resend',
    'editor.resave': 'Save again',
    'editor.discard': 'Discard',
    'editor.imagesAttaching': 'Images are being attached',
    'editor.entryWithImagesSaving': 'Entry with images is being saved',
    'editor.discardImagesConfirm':
      'Discard these images? If saving was uncertain, the entry may already be saved.',
    'editor.openLink': 'Open link: {title} ({href})',
    'editor.linkPreviewLoading': 'Loading preview…',
    'editor.openLinkPlain': 'Open link: {href}',
    'editor.imagePickerDialog': 'Image picker',
    'editor.imagePickerTitle': 'Choose images',
    'editor.imagePickerClose': 'Close image picker',
    'editor.imagesSelectedCount': '{count} / {available} images selected',
    'editor.gallery': 'Gallery',
    'editor.takePhoto': 'Take photo',
    'editor.imagePreviewAlt': 'Image preview',
    'editor.confirmSave': 'Save',
    'editor.confirmApply': 'Use',
    'editor.maxFourImagesPickFewer':
      'At most four images per entry. Please choose fewer.',
    'editor.imagesPreparing': 'Preparing images…',
    'editor.imagePickerUnavailable': 'Image picker unavailable.',
    'editor.imagePrepareFailed': "This image couldn't be prepared.",
    'editor.imagesStillPreparing':
      'Images are still being prepared. The selection is kept.',
  },
);
