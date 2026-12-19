const CACHE_NAME = "keysinc-attendance-v1";
const DATABASE_NAME = "keysinc-attendance";
const STORE_NAME = "attendance-queue";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method === "GET" &&
    url.origin === self.location.origin &&
    url.pathname.startsWith("/_next/static/")
  ) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) ?? Response.error();
      }
    })());
    return;
  }
  if (request.mode !== "navigate") return;
  if (!/^\/class\/[0-9a-f-]+$/i.test(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cacheKey = new Request(`${url.origin}${url.pathname}`);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(cacheKey, response.clone());
      return response;
    } catch {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      return Response.error();
    }
  })());
});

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

async function queueOperation(mode, operation) {
  const database = await openQueueDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const request = operation(store);
    transaction.oncomplete = () => {
      database.close();
      resolve(request?.result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
  });
}

async function syncAttendance() {
  const records = await queueOperation("readonly", (store) => store.getAll());
  for (const record of records) {
    try {
      let scanGrant = record.scanGrant;
      if (!scanGrant) {
        const verificationResponse = await fetch("/api/attendance/session/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            qrToken: record.payload.qrToken,
            indexNumber: record.payload.indexNumber,
            latitude: record.payload.latitude,
            longitude: record.payload.longitude,
            accuracy: record.payload.accuracy,
            deviceFingerprint: record.payload.deviceFingerprint,
            deviceMetadata: record.payload.deviceMetadata,
          }),
        });
        const verification = await verificationResponse.json();
        if (!verificationResponse.ok) {
          if (verificationResponse.status >= 500) {
            throw new Error(verification.message ?? "Attendance verification is temporarily unavailable.");
          }
          record.error = verification.message ?? "This queued scan could not be verified.";
          await queueOperation("readwrite", (store) => store.put(record));
          continue;
        }
        scanGrant = verification.scanGrant;
        record.scanGrant = scanGrant;
        await queueOperation("readwrite", (store) => store.put(record));
      }

      let attendanceResponse = await fetch("/api/attendance/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanGrant }),
      });
      let attendance = await attendanceResponse.json();
      if (attendance.code === "GRANT_EXPIRED" && record.payload.qrToken) {
        const verificationResponse = await fetch("/api/attendance/session/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            qrToken: record.payload.qrToken,
            indexNumber: record.payload.indexNumber,
            latitude: record.payload.latitude,
            longitude: record.payload.longitude,
            accuracy: record.payload.accuracy,
            deviceFingerprint: record.payload.deviceFingerprint,
            deviceMetadata: record.payload.deviceMetadata,
          }),
        });
        const verification = await verificationResponse.json();
        if (!verificationResponse.ok) {
          if (verificationResponse.status >= 500) throw new Error(verification.message ?? "Attendance verification is temporarily unavailable.");
          record.error = verification.message ?? "This queued scan could not be verified.";
          await queueOperation("readwrite", (store) => store.put(record));
          continue;
        }
        scanGrant = verification.scanGrant;
        record.scanGrant = scanGrant;
        record.error = null;
        await queueOperation("readwrite", (store) => store.put(record));
        attendanceResponse = await fetch("/api/attendance/signin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scanGrant }),
        });
        attendance = await attendanceResponse.json();
      }
      if (!attendanceResponse.ok) {
        if (attendanceResponse.status >= 500) {
          throw new Error(attendance.message ?? "Attendance sync is temporarily unavailable.");
        }
        record.error = attendance.message ?? "Queued sign-in could not be submitted.";
        await queueOperation("readwrite", (store) => store.put(record));
        continue;
      }
      await queueOperation("readwrite", (store) => store.delete(record.id));
    } catch (error) {
      record.error = error instanceof Error ? error.message : "Attendance sync failed.";
      console.error("[attendance-sync] Failed to sync queued attendance:", error);
      try {
        await queueOperation("readwrite", (store) => store.put(record));
      } catch (storageError) {
        console.error("[attendance-sync] Could not save the sync error:", storageError);
      }
    }
  }
}

self.addEventListener("sync", (event) => {
  if (event.tag === "attendance-sync") {
    event.waitUntil(
      syncAttendance().catch((error) => {
        console.error("[attendance-sync] Background sync failed:", error);
      }),
    );
  }
});
