"use client";

import { use, useEffect, useState } from "react";
import BrandLogo from "../../BrandLogo";
import { enqueueAttendance, syncAttendanceQueue } from "../../../lib/attendanceQueue";

function formatSignedAt(value) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Accra",
  }).format(new Date(value));
}

function getDeviceFingerprint() {
  try {
    let fingerprint = window.localStorage.getItem("keysinc_device_fingerprint");
    if (!fingerprint) {
      fingerprint = window.crypto.randomUUID();
      window.localStorage.setItem("keysinc_device_fingerprint", fingerprint);
    }
    return fingerprint;
  } catch {
    return window.crypto.randomUUID();
  }
}

function getBrowserLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser does not support location access."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          latitude: Number(coords.latitude),
          longitude: Number(coords.longitude),
          accuracy: Number(coords.accuracy),
        }),
      (geoError) => {
        if (geoError?.code === geoError.PERMISSION_DENIED) {
          reject(
            new Error(
              "Location access is required. Allow location permission in your browser and try again.",
            ),
          );
          return;
        }
        if (geoError?.code === geoError.TIMEOUT) {
          reject(new Error("Location request timed out. Move to a clearer spot or try again."));
          return;
        }
        reject(
          new Error(
            "Could not determine your current location. Check location services and try again.",
          ),
        );
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

export default function StudentSignInPage({ params, searchParams }) {
  const { sessionId } = use(params);
  const { qrToken: tokenParam } = use(searchParams);
  const qrToken = typeof tokenParam === "string" ? tokenParam : "";
  const [indexNumber, setIndexNumber] = useState("");
  const [sessionState, setSessionState] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const sessionInfo = sessionState?.sessionId === sessionId ? sessionState.info : null;
  const sessionError = sessionState?.sessionId === sessionId ? sessionState.error : "";
  const requireGeofence = sessionInfo?.requireGeofence === true;

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/service-worker.js").catch((registrationError) => {
        console.error("[attendance-pwa] Service worker registration failed:", registrationError);
      });
    }

    let cancelled = false;

    fetch(`/api/attendance/session/${sessionId}`, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not load class details.");
        if (!cancelled) setSessionState({ sessionId, info: body, error: "" });
      })
      .catch((loadError) => {
        if (!cancelled) setSessionState({ sessionId, info: null, error: loadError.message });
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, qrToken]);

  useEffect(() => {
    function onOnline() {
      syncAttendanceQueue()
        .then(({ synced, failed }) => {
          if (synced) {
            setNotice(`${synced} queued attendance record${synced === 1 ? "" : "s"} synced.`);
          }
          if (failed?.length) {
            setError(typeof failed[0] === "string" ? failed[0] : failed[0]?.message ?? "Some queued records failed to sync.");
          }
        })
        .catch((syncError) => setError(syncError.message));
    }

    window.addEventListener("online", onOnline);
    if (navigator.onLine) onOnline();
    return () => window.removeEventListener("online", onOnline);
  }, []);

  async function sendGrant(scanGrant) {
    const response = await fetch("/api/attendance/signin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scanGrant }),
    });
    const body = await response.json();
    if (!response.ok || !body.ok) {
      const err = new Error(body.message ?? "Sign-in could not be completed.");
      err.status = response.status;
      err.code = body.code;
      throw err;
    }
    setResult(body);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setNotice("");

    try {
      const location = requireGeofence ? await getBrowserLocation() : {};
      const payload = {
        sessionId,
        qrToken,
        indexNumber: indexNumber.trim().toUpperCase(),
        ...location,
        deviceFingerprint: getDeviceFingerprint(),
        deviceMetadata: {
          userAgent: navigator.userAgent,
          platform: navigator.platform,
        },
      };

      if (!navigator.onLine) {
        await enqueueAttendance(payload);
        setNotice(
          "You are offline. Your scan is saved on this device and will sync automatically within 24 hours.",
        );
        return;
      }

      let scanGrant;
      try {
        const verificationResponse = await fetch("/api/attendance/session/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const verification = await verificationResponse.json();
        if (!verificationResponse.ok) {
          const verificationError = new Error(
            verification.message ?? "This attendance scan could not be verified.",
          );
          verificationError.status = verificationResponse.status;
          verificationError.code = verification.code;
          throw verificationError;
        }
        scanGrant = verification.scanGrant;
      } catch (verificationError) {
        if (
          !(verificationError instanceof TypeError) &&
          typeof verificationError.status === "number" &&
          verificationError.status < 500
        ) {
          throw verificationError;
        }
        await enqueueAttendance(payload);
        setNotice("Connection lost. Your scan is saved on this device and will sync automatically.");
        return;
      }

      try {
        await sendGrant(scanGrant);
      } catch (submissionError) {
        if (
          !(submissionError instanceof TypeError) &&
          typeof submissionError.status === "number" &&
          submissionError.status < 500
        ) {
          throw submissionError;
        }
        await enqueueAttendance(payload, scanGrant);
        setNotice(
          "Connection lost. Your verified scan is saved on this device and will sync automatically.",
        );
      }
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f3f5f4] px-5 py-10 text-[#172b27]">
      <section className="w-full max-w-lg border border-[#d6dfda] bg-white px-7 py-9 shadow-[0_18px_60px_rgba(23,43,39,0.08)] sm:px-10">
        <header className="mb-8 border-b border-[#e5ebe7] pb-6">
          <BrandLogo className="mb-6 h-auto w-[230px] sm:w-[270px]" />
          <h1 className="text-3xl font-semibold tracking-tight">Class sign-in</h1>
          <p className="mt-2 text-sm text-[#64756e]">
            Scan the lecturer&apos;s current QR code
            {requireGeofence ? " and allow browser location" : ""} to record attendance.
          </p>
          {sessionInfo && (
            <dl className="mt-5 grid gap-2 border-t border-[#e5ebe7] pt-4 text-sm">
              <div>
                <dt className="inline font-medium">Cohort: </dt>
                <dd className="inline text-[#65756e]">
                  {sessionInfo.cohortName ?? "Department class"}
                </dd>
              </div>
              <div>
                <dt className="inline font-medium">Course: </dt>
                <dd className="inline text-[#65756e]">
                  {sessionInfo.courseName} ({sessionInfo.courseCode})
                </dd>
              </div>
              <div>
                <dt className="inline font-medium">Venue: </dt>
                <dd className="inline text-[#65756e]">{sessionInfo.venue}</dd>
              </div>
              <div>
                <dt className="inline font-medium">Lecturer: </dt>
                <dd className="inline text-[#65756e]">{sessionInfo.lecturer ?? "Not specified"}</dd>
              </div>
            </dl>
          )}
        </header>

        {sessionError && !qrToken ? (
          <p
            role="alert"
            className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-3 py-2 text-sm text-[#8f3029]"
          >
            {sessionError}
          </p>
        ) : result ? (
          <div role="status" className="border-l-2 border-[#25815d] bg-[#eef7f1] px-5 py-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#23724f]">
              Attendance recorded
            </p>
            <h2 className="mt-2 text-xl font-semibold">{result.fullName}</h2>
            <p className="mt-1 text-sm text-[#41574e]">{result.courseName}</p>
            <p className="mt-4 text-sm text-[#65756e]">{result.indexNumber}</p>
            <p className="mt-1 text-sm text-[#65756e]">{formatSignedAt(result.signedAt)}</p>
          </div>
        ) : !qrToken ? (
          <p
            role="status"
            className="border-l-2 border-[#c28a20] bg-[#fff8e8] px-3 py-2 text-sm text-[#77520e]"
          >
            Scan the rotating QR code displayed by your lecturer. A direct link is not valid for
            attendance.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {sessionError && (
              <p
                role="status"
                className="border-l-2 border-[#c28a20] bg-[#fff8e8] px-3 py-2 text-sm text-[#77520e]"
              >
                Class details are unavailable. The signed scan will still be checked when you submit.
              </p>
            )}
            {sessionInfo && !sessionInfo.isActive && (
              <p
                role="status"
                className="border-l-2 border-[#c28a20] bg-[#fff8e8] px-3 py-2 text-sm text-[#77520e]"
              >
                This session is closed. A previously captured offline scan may still sync for up to 24
                hours.
              </p>
            )}
            <div>
              <label htmlFor="index-number" className="mb-2 block text-sm font-medium">
                Student index number
              </label>
              <input
                id="index-number"
                name="indexNumber"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                required
                minLength={3}
                maxLength={32}
                value={indexNumber}
                onChange={(event) => setIndexNumber(event.target.value.toUpperCase())}
                className="h-12 w-full border border-[#bdcbc4] bg-white px-3 text-base outline-none transition focus:border-[#245c4b] focus:ring-2 focus:ring-[#245c4b]/20"
              />
            </div>

            {notice && (
              <p
                role="status"
                className="border-l-2 border-[#25815d] bg-[#eef7f1] px-3 py-2 text-sm text-[#23724f]"
              >
                {notice}
              </p>
            )}
            {error && (
              <p
                role="alert"
                className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-3 py-2 text-sm text-[#8f3029]"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex h-12 w-full items-center justify-center bg-[#245c4b] px-4 text-sm font-semibold text-white transition hover:bg-[#194938] disabled:cursor-wait disabled:opacity-60"
            >
              {submitting
                ? (requireGeofence ? "Verifying location..." : "Signing in...")
                : (requireGeofence ? "Verify location and sign in" : "Sign in")}
            </button>
          </form>
        )}
        <footer className="mt-8 border-t border-[#edf1ee] pt-4 text-center text-xs text-[#89978f]">
          Powered by KeySinc Solutions
        </footer>
      </section>
    </main>
  );
}