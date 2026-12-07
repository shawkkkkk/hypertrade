let opened;
function database() {
  if (!opened)
    opened = new Promise((resolve, reject) => {
      const request = indexedDB.open("hypertrade-terminal", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("state");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  return opened;
}
// Read, check and update in one transaction, including simultaneous tabs.
export async function edit(key, callback) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state", "readwrite");
    const bucket = tx.objectStore("state");
    let result, failure;
    const read = bucket.get(key);
    read.onsuccess = () => {
      try {
        result = callback(read.result);
        bucket.put(result, key);
      } catch (err) {
        failure = err;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () =>
      reject(failure ?? tx.error ?? Error("Storage operation interrupted."));
    tx.onerror = () => reject(tx.error);
  });
}
export async function read(key) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db.transaction("state").objectStore("state").get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
