"use client";

import { Camera } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface WebcamProctorProps {
  enabled: boolean;
  roomCode: string;
}

/**
 * Optional consented webcam snapshot uploader (every 45 seconds).
 */
export function WebcamProctor({ enabled, roomCode }: WebcamProctorProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [camActive, setCamActive] = useState(false);

  useEffect(() => {
    if (!enabled) return;

    let stream: MediaStream | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const captureAndUpload = async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;

      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 240;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, 320, 240);
      const imageData = canvas.toDataURL("image/jpeg", 0.55);

      try {
        await fetch(`/api/session/${roomCode}/snapshot`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageData }),
        });
      } catch {
        // Non-blocking snapshot upload
      }
    };

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: 320, height: 240, facingMode: "user" },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCamActive(true);
        setTimeout(captureAndUpload, 3000);
        intervalId = setInterval(captureAndUpload, 45000);
      } catch {
        setCamActive(false);
      }
    })();

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [enabled, roomCode]);

  if (!enabled) return null;

  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
      <Camera className="h-3.5 w-3.5" />
      <span>{camActive ? "Proctor Cam On" : "Cam Requested"}</span>
      <video ref={videoRef} muted playsInline className="hidden" />
    </div>
  );
}
