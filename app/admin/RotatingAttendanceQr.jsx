"use client";

import { useEffect, useState } from "react";
import Image from "next/image";

export default function RotatingAttendanceQr({ sessionId, courseCode }) {
  const [qr, setQr] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const response = await fetch(`/api/attendance/qr?sessionId=${encodeURIComponent(sessionId)}`, {
          cache: "no-store",
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not generate attendance QR.");
        if (!cancelled) {
          setQr(body);
          setError("");
        }
      } catch (refreshError) {
        if (!cancelled) setError(refreshError.message);
      }
    }

    refresh();
    const timer = window.setInterval(refresh, 35_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [sessionId]);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(qr.url);
      setError("");
    } catch {
      setError("Could not copy the rotating QR link.");
    }
  }

  return (
    <div className="flex flex-col items-center gap-2">
      {qr ? (
        <Image
          src={qr.qrCode}
          alt={`Rotating attendance QR code for ${courseCode}`}
          width={144}
          height={144}
          unoptimized
          className="size-36 border border-[#e0e7e2] bg-white p-1"
        />
      ) : (
        <div className="flex size-36 items-center justify-center border border-[#e0e7e2] bg-white p-3 text-center text-xs text-[#718078]">
          {error || "Preparing secure QR..."}
        </div>
      )}
      <p className="text-center text-xs text-[#718078]">Refreshes every 45 seconds</p>
      {qr && <button type="button" onClick={copyUrl} className="text-xs font-medium text-[#245c4b] underline underline-offset-4">Copy current QR link</button>}
      {error && qr && <p role="alert" className="max-w-40 text-center text-xs text-[#8f3029]">{error}</p>}
    </div>
  );
}
