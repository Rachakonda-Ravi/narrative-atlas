let connection;

function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('narrative-atlas', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}

export async function readBrowser(name) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction('workspace').objectStore('workspace').get(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function updateBrowser(name, change) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('workspace', 'readwrite');
    const store = transaction.objectStore('workspace');
    const request = store.get(name);
    let result;
    let failure;
    request.onsuccess = () => {
      try { result = change(request.result); store.put(result, name); }
      catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure ?? transaction.error);
  });
}
