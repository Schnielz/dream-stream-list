/*
 * Android share target wrapper (ADR-31 §9, phase 3a).
 * Keep the database and store literals identical to share-inbox.ts.
 */
const SHARE_INBOX_DB = 'dream-stream-share-inbox';
const SHARE_INBOX_STORE = 'shares';
const SHARE_INBOX_VERSION = 1;
const SHARE_MAX_FILES = 4;
const SHARE_MAX_FILE_BYTES = 25 * 1024 * 1024;
const SHARE_MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const SHARE_MAX_RECORDS = 8;
const SHARE_MAX_INBOX_BYTES = 100 * 1024 * 1024;
const SHARE_MAX_AGE = 24 * 60 * 60 * 1000;
const SHARE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

// This listener must be registered before ngsw: ngsw also answers POSTs.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method === 'POST' &&
    url.origin === self.location.origin &&
    (url.pathname === '/share' || url.pathname === '/share/')
  ) {
    event.respondWith(handleShare(request));
    event.stopImmediatePropagation();
  }
});

importScripts('./ngsw-worker.js');

function shareRedirect(fields, error, inbox) {
  const params = new URLSearchParams();
  for (const key of ['title', 'text', 'url']) {
    if (fields[key]) params.set(key, fields[key]);
  }
  if (inbox) params.set('inbox', inbox);
  if (error) params.set('shareError', error);
  const query = params.toString();
  return Response.redirect(
    new URL(`/share${query ? `?${query}` : ''}`, self.location.origin).href,
    303,
  );
}

function openShareInbox() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(
      SHARE_INBOX_DB,
      SHARE_INBOX_VERSION,
    );
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SHARE_INBOX_STORE)) {
        db.createObjectStore(SHARE_INBOX_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Share inbox is blocked'));
  });
}

function inboxFullError() {
  const error = new Error('Share inbox is full');
  error.code = 'full';
  return error;
}

async function storeShare(record) {
  const db = await openShareInbox();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(SHARE_INBOX_STORE, 'readwrite');
      const store = transaction.objectStore(SHARE_INBOX_STORE);
      const read = store.getAll();
      read.onsuccess = () => {
        const cutoff = Date.now() - SHARE_MAX_AGE;
        const kept = [];
        for (const old of read.result) {
          if (old.createdAt < cutoff) store.delete(old.id);
          else kept.push(old);
        }
        const oldBytes = kept.reduce(
          (sum, item) =>
            sum +
            (item.files || []).reduce(
              (fileSum, file) => fileSum + (file.size || 0),
              0,
            ),
          0,
        );
        const newBytes = record.files.reduce(
          (sum, file) => sum + file.size,
          0,
        );
        if (
          kept.length >= SHARE_MAX_RECORDS ||
          oldBytes + newBytes > SHARE_MAX_INBOX_BYTES
        ) {
          reject(inboxFullError());
          return;
        }
        store.put(record);
      };
      read.onerror = () => reject(read.error);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

async function handleShare(request) {
  let form;
  try {
    form = await request.formData();
  } catch {
    return shareRedirect({}, 'read');
  }

  const fields = {};
  for (const key of ['title', 'text', 'url']) {
    const value = form.get(key);
    if (typeof value === 'string') fields[key] = value.slice(0, 10_000);
  }

  const sent = form
    .getAll('images')
    .filter((value) => value instanceof File && value.size > 0);
  const totalBytes = sent.reduce((sum, file) => sum + file.size, 0);
  if (
    sent.some((file) => file.size > SHARE_MAX_FILE_BYTES) ||
    totalBytes > SHARE_MAX_TOTAL_BYTES
  ) {
    return shareRedirect(fields, 'size');
  }

  const valid = sent.filter((file) => SHARE_TYPES.has(file.type));
  if (sent.length > 0 && valid.length === 0) {
    return shareRedirect(fields, 'type');
  }
  if (sent.length === 0) return shareRedirect(fields);

  const dropped = Math.max(0, valid.length - SHARE_MAX_FILES);
  const record = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    files: valid.slice(0, SHARE_MAX_FILES).map((file) => ({
      blob: file.slice(0, file.size, file.type),
      type: file.type,
      size: file.size,
    })),
    dropped,
    skipped: valid.length !== sent.length,
  };
  try {
    await storeShare(record);
    return shareRedirect(fields, null, record.id);
  } catch (error) {
    return shareRedirect(fields, error?.code === 'full' ? 'full' : 'read');
  }
}
