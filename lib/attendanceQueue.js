const DATABASE_NAME = "keysinc-attendance";
const STORE_NAME = "attendance-queue";

function openQueueDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function queueTransaction(mode, callback) {
  const database = await openQueueDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const result = callback(store);
    transaction.oncomplete = () => {
      database.close();
      resolve(result?.result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
  });
}

export async function enqueueAttendance(payload, scanGrant = null) {
  const record = {
    id: crypto.randomUUID(),
    payload,
    scanGrant,
    queuedAt: Date.now(),
    error: null,
  };
  await queueTransaction("readwrite", (store) => store.add(record));
  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.ready;
    if (registration.sync) {
      try {
        await registration.sync.register("attendance-sync");
      } catch (error) {
        console.warn("[attendance-pwa] Background sync registration failed; the queue will retry when this page is online.", error);
      }
    }
  }
}

function readQueue() {
  return queueTransaction("readonly", (store) => store.getAll());
}

async function writeRecord(record) {
  await queueTransaction("readwrite", (store) => store.put(record));
}

async function removeRecord(id) {
  await queueTransaction("readwrite", (store) => store.delete(id));
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  return { response, result };
}

export async function syncAttendanceQueue() {
  const records = await readQueue();
  let synced = 0;
  const failed = [];

  for (const record of records) {
    if (!navigator.onLine) break;
    try {
      let scanGrant = record.scanGrant;
      if (!scanGrant) {
        const verification = await postJson("/api/attendance/session/verify", {
          qrToken: record.payload.qrToken,
          indexNumber: record.payload.indexNumber,
          latitude: record.payload.latitude,
          longitude: record.payload.longitude,
          accuracy: record.payload.accuracy,
          deviceFingerprint: record.payload.deviceFingerprint,
          deviceMetadata: record.payload.deviceMetadata,
        });
        if (!verification.response.ok) {
          if (verification.response.status >= 500) break;
          record.error = verification.result.message ?? "This queued scan could not be verified.";
          await writeRecord(record);
          failed.push(record.error);
          continue;
        }
        scanGrant = verification.result.scanGrant;
        record.scanGrant = scanGrant;
        await writeRecord(record);
      }

      let attendance = await postJson("/api/attendance/signin", { scanGrant });
      if (attendance.result.code === "GRANT_EXPIRED" && record.payload.qrToken) {
        const verification = await postJson("/api/attendance/session/verify", {
          qrToken: record.payload.qrToken,
          indexNumber: record.payload.indexNumber,
          latitude: record.payload.latitude,
          longitude: record.payload.longitude,
          accuracy: record.payload.accuracy,
          deviceFingerprint: record.payload.deviceFingerprint,
          deviceMetadata: record.payload.deviceMetadata,
        });
        if (!verification.response.ok) {
          if (verification.response.status >= 500) break;
          record.error = verification.result.message ?? "This queued scan could not be verified.";
          await writeRecord(record);
          failed.push(record.error);
          continue;
        }
        scanGrant = verification.result.scanGrant;
        record.scanGrant = scanGrant;
        record.error = null;
        await writeRecord(record);
        attendance = await postJson("/api/attendance/signin", { scanGrant });
      }
      if (!attendance.response.ok) {
        if (attendance.response.status >= 500) break;
        record.error = attendance.result.message ?? "Queued sign-in could not be submitted.";
        await writeRecord(record);
        failed.push(record.error);
        continue;
      }
      await removeRecord(record.id);
      synced += 1;
    } catch (error) {
      if (error instanceof TypeError) break;
      throw error;
    }
  }

  return { synced, failed };
}
