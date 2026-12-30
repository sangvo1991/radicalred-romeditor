const DATABASE = 'radical-red-rom-workshop';
const STORE = 'files';
const LAST_FILE = 'last-opened';
const KEEP_FOR = 48 * 60 * 60 * 1000;

let connection;

function openCache() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('File storage is blocked.'));
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          connection = undefined;
        };
        resolve(database);
      };
    }).catch(error => {
      connection = undefined;
      throw error;
    });
  }
  return connection;
}

async function updateLastFile(update) {
  const database = await openCache();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const request = store.get(LAST_FILE);
    let result = null;
    request.onsuccess = () => { result = update(request.result, store); };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error('File storage was interrupted.'));
  });
}

export function readCachedFile(bundledVersion) {
  return updateLastFile((entry, store) => {
    if (!entry) return null;
    const expired = entry.expiresAt <= Date.now();
    const olderBundle = entry.bundledVersion !== null && entry.bundledVersion !== bundledVersion;
    if (expired || olderBundle) {
      store.delete(LAST_FILE);
      return null;
    }
    return entry;
  });
}

export function cacheOpenedFile(name, bytes, bundledVersion) {
  const openedAt = Date.now();
  const entry = { name, data: new Blob([bytes]), bundledVersion, openedAt, expiresAt: openedAt + KEEP_FOR };
  return updateLastFile((previous, store) => {
    if (previous?.openedAt > openedAt) return null;
    store.put(entry, LAST_FILE);
    return entry.expiresAt;
  });
}

export function clearExpiredFile() {
  return updateLastFile((entry, store) => {
    if (entry && entry.expiresAt <= Date.now()) store.delete(LAST_FILE);
  });
}
