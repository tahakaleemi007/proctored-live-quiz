"use client";

import { ViolationType } from "@/lib/types";
import { AlertTriangle, Maximize2, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

interface ProctorGuardProps {
  active: boolean;
  roomCode: string;
  participantId: string;
  violationCount: number;
  onViolationResponse: (res: {
    action: "warn" | "locked";
    violationCount: number;
    status: string;
  }) => void;
  children: React.ReactNode;
}

export function ProctorGuard({
  active,
  roomCode,
  participantId,
  violationCount,
  onViolationResponse,
  children,
}: ProctorGuardProps) {
  const [isFullscreen, setIsFullscreen] = useState(true);
  const [duplicateTabBlocked, setDuplicateTabBlocked] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [warningModal, setWarningModal] = useState<{
    strike: number;
    reason: string;
  } | null>(null);

  const lastViolationAtRef = useRef<number>(0);
  const reportingRef = useRef<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2600);
  }, []);

  const reportViolation = useCallback(
    async (type: ViolationType, details: string) => {
      if (!active) return;
      const now = Date.now();
      // Debounce simultaneous events (e.g., blur + visibilitychange firing together)
      if (now - lastViolationAtRef.current < 1200 || reportingRef.current) {
        return;
      }
      lastViolationAtRef.current = now;
      reportingRef.current = true;

      try {
        const res = await fetch(`/api/session/${roomCode}/violation`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type, details }),
        });
        if (res.ok) {
          const json = await res.json();
          if (!json.ignored) {
            onViolationResponse({
              action: json.action,
              violationCount: json.violationCount,
              status: json.status,
            });
            if (json.action === "warn") {
              setWarningModal({
                strike: json.violationCount,
                reason: details,
              });
            }
          }
        }
      } catch {
        // Ignore network errors during violation post; next sync catches status
      } finally {
        reportingRef.current = false;
      }
    },
    [active, roomCode, onViolationResponse]
  );

  const requestFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      setIsFullscreen(true);
    } catch {
      showToast("Please allow fullscreen mode in your browser to continue.");
    }
  }, [showToast]);

  // Monitor fullscreen state
  useEffect(() => {
    if (!active) return;

    setIsFullscreen(Boolean(document.fullscreenElement));

    const handleFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (!fs) {
        reportViolation("fullscreen_exit", "Exited fullscreen mode during active quiz");
      }
    };

    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, [active, reportViolation]);

  // Monitor visibilitychange & window blur
  useEffect(() => {
    if (!active) return;

    const handleVisibility = () => {
      if (document.hidden) {
        reportViolation("tab_switch", "Switched browser tab or minimized window");
      }
    };

    const handleBlur = () => {
      reportViolation("window_blur", "Window lost focus");
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
    };
  }, [active, reportViolation]);

  // Disable right-click, copy/cut/paste, selection, print, and DevTools shortcuts
  useEffect(() => {
    if (!active) return;

    const blockEvent = (e: Event, label: string) => {
      e.preventDefault();
      showToast(`${label} is disabled during the proctored exam.`);
    };

    const onContextMenu = (e: MouseEvent) => blockEvent(e, "Right-click");
    const onCopy = (e: ClipboardEvent) => blockEvent(e, "Copying");
    const onCut = (e: ClipboardEvent) => blockEvent(e, "Cutting");
    const onPaste = (e: ClipboardEvent) => blockEvent(e, "Pasting");
    const onSelectStart = (e: Event) => e.preventDefault();
    const onBeforePrint = () => {
      showToast("Printing is disabled during the exam.");
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      const isDevTools =
        e.key === "F12" ||
        (mod && e.shiftKey && ["i", "j", "c"].includes(key)) ||
        (e.metaKey && e.altKey && ["i", "j", "c"].includes(key)) ||
        (mod && key === "u");

      if (isDevTools) {
        e.preventDefault();
        e.stopPropagation();
        reportViolation(
          "devtools_shortcut",
          `Blocked developer tools shortcut (${e.key.toUpperCase()})`
        );
        return;
      }

      const isBlockedClipboardOrPrint =
        mod && ["c", "v", "x", "p", "s", "a"].includes(key);

      if (isBlockedClipboardOrPrint) {
        e.preventDefault();
        e.stopPropagation();
        showToast("Clipboard, save, and print shortcuts are disabled.");
      }
    };

    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    document.addEventListener("selectstart", onSelectStart);
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("selectstart", onSelectStart);
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [active, reportViolation, showToast]);

  // Single-tab lock within same browser via BroadcastChannel + sessionStorage
  useEffect(() => {
    if (!active || typeof window === "undefined" || !("BroadcastChannel" in window)) return;

    let tabId = sessionStorage.getItem(`pq_tab_${roomCode}`);
    if (!tabId) {
      tabId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(`pq_tab_${roomCode}`, tabId);
    }

    const bc = new BroadcastChannel(`pq_lock_${roomCode}_${participantId}`);
    bc.postMessage({ type: "ping", tabId });

    bc.onmessage = (ev) => {
      const msg = ev.data as { type?: string; tabId?: string };
      if (!msg?.tabId || msg.tabId === tabId) return;

      if (msg.type === "ping") {
        bc.postMessage({ type: "pong", tabId });
      } else if (msg.type === "pong") {
        setDuplicateTabBlocked(true);
        reportViolation("duplicate_tab", "Opened a second quiz tab in the same browser");
      }
    };

    return () => {
      bc.close();
    };
  }, [active, roomCode, participantId, reportViolation]);

  if (duplicateTabBlocked && active) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-4">
        <div className="max-w-md rounded-2xl border border-rose-300 bg-rose-50 p-6 text-center dark:border-rose-900 dark:bg-rose-950/40">
          <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-rose-600" />
          <h2 className="text-lg font-bold text-rose-800 dark:text-rose-200">
            Duplicate Tab Blocked
          </h2>
          <p className="mt-2 text-sm text-rose-700 dark:text-rose-300">
            Another active quiz tab is already open in this browser. Close this tab and
            return to your original exam tab.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="proctor-no-print no-select-exam relative">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-lg dark:bg-slate-800">
          {toast}
        </div>
      )}

      {/* Strike 1 & 2 Warning Modal */}
      {warningModal && active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-amber-300 bg-white p-6 shadow-2xl dark:border-amber-800 dark:bg-slate-900">
            <div className="flex items-center gap-3 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-7 w-7 shrink-0" />
              <h3 className="text-lg font-bold">
                Proctoring Warning ({warningModal.strike} of 2)
              </h3>
            </div>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
              Violation logged: <span className="font-semibold">{warningModal.reason}</span>
            </p>
            <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
              {warningModal.strike >= 2
                ? "FINAL WARNING: One more violation (Strike 3) will automatically submit and lock your attempt."
                : "3 violations will automatically submit and lock your exam."}
            </p>
            <button
              type="button"
              onClick={() => {
                setWarningModal(null);
                if (!document.fullscreenElement) {
                  requestFullscreen();
                }
              }}
              className="mt-5 w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
            >
              Acknowledge & Return to Exam
            </button>
          </div>
        </div>
      )}

      {/* Forced Fullscreen Gate */}
      {active && !isFullscreen && !warningModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 text-center text-white shadow-2xl">
            <Maximize2 className="mx-auto mb-3 h-10 w-10 text-indigo-400" />
            <h2 className="text-xl font-bold">Fullscreen Mode Required</h2>
            <p className="mt-2 text-sm text-slate-300">
              Your timer continues running on the server. Re-enter fullscreen immediately to
              view and answer your current question. (Violations: {violationCount}/3)
            </p>
            <button
              type="button"
              onClick={requestFullscreen}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-500"
            >
              <Maximize2 className="h-4 w-4" />
              Enter Fullscreen
            </button>
          </div>
        </div>
      )}

      {children}
    </div>
  );
}
