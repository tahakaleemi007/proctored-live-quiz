"use client";

import { ProctorGuard } from "@/components/ProctorGuard";
import { ThemeToggle } from "@/components/ThemeToggle";
import { WebcamProctor } from "@/components/WebcamProctor";
import { getSupabaseBrowser } from "@/lib/supabase-browser";
import {
  ClientQuestionPayload,
  LeaderboardEntry,
  ParticipantStatus,
  SessionStatus,
} from "@/lib/types";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Maximize2,
  PauseCircle,
  ShieldCheck,
  Trophy,
  Users,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

interface BreakdownItem {
  index: number;
  questionId: string;
  prompt: string;
  points: number;
  pointsAwarded: number;
  isCorrect: boolean;
  timedOut: boolean;
  selectedText: string | null;
  correctText: string;
}

interface RoomStateResponse {
  authenticated: boolean;
  serverTime: string;
  roomCode: string;
  sessionStatus: SessionStatus;
  joinedCount: number;
  maxParticipants: number;
  countdownRemainingMs?: number;
  sessionRemainingMs?: number;
  questionRemainingMs?: number;
  quiz: {
    title: string;
    description: string | null;
    perQuestionSeconds: number;
    totalDurationSeconds: number;
    allowWebcamProctoring: boolean;
    totalQuestions: number;
  };
  participant?: {
    id: string;
    displayName: string;
    status: ParticipantStatus;
    currentQuestionIndex: number;
    violationCount: number;
    score: number;
    correctCount: number;
    webcamConsented: boolean;
    finishedAt: string | null;
  };
  currentQuestion?: ClientQuestionPayload | null;
  leaderboard?: LeaderboardEntry[];
  resultsBreakdown?: BreakdownItem[];
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function ParticipantRoomPage() {
  const params = useParams<{ code: string }>();
  const code = params.code;

  const [state, setState] = useState<RoomStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState("");
  const [webcamConsented, setWebcamConsented] = useState(false);
  const [joining, setJoining] = useState(false);

  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);

  // Synced server clock anchor
  const [syncedAtClientMs, setSyncedAtClientMs] = useState<number>(Date.now());
  const [nowMs, setNowMs] = useState<number>(Date.now());
  const autoTimeoutFiredForQ = useRef<string | null>(null);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch(`/api/session/${code}/state`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Room not found.");
        setLoading(false);
        return;
      }
      setState(json as RoomStateResponse);
      setSyncedAtClientMs(Date.now());
      setError(null);
      setLoading(false);
    } catch {
      setError("Network error connecting to room.");
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    fetchState();
    const interval = setInterval(fetchState, 5000);
    return () => clearInterval(interval);
  }, [fetchState]);

  // Subscribe to Supabase Realtime Broadcast for instant start/pause/kick/leaderboard updates
  useEffect(() => {
    const supabase = getSupabaseBrowser();
    if (!supabase) return;

    const channel = supabase
      .channel(`room:${code}`)
      .on("broadcast", { event: "*" }, () => {
        fetchState();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [code, fetchState]);

  // Local 250ms tick purely for smooth countdown display based on server remainingMs
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  // Reset selected option and transient error when question changes
  const currentQId = state?.currentQuestion?.id || null;
  useEffect(() => {
    setSelectedOption(null);
    setError(null);
    autoTimeoutFiredForQ.current = null;
  }, [currentQId]);

  const elapsedSinceSync = Math.max(0, nowMs - syncedAtClientMs);

  const countdownMs = useMemo(() => {
    if (!state || state.sessionStatus !== "countdown") return 0;
    return Math.max(0, (state.countdownRemainingMs ?? 0) - elapsedSinceSync);
  }, [state, elapsedSinceSync]);

  const sessionRemainingMs = useMemo(() => {
    if (!state) return 0;
    if (state.sessionStatus === "paused") return state.sessionRemainingMs ?? 0;
    return Math.max(0, (state.sessionRemainingMs ?? 0) - elapsedSinceSync);
  }, [state, elapsedSinceSync]);

  const questionRemainingMs = useMemo(() => {
    if (!state) return 0;
    if (state.sessionStatus === "paused") return state.questionRemainingMs ?? 0;
    return Math.max(0, (state.questionRemainingMs ?? 0) - elapsedSinceSync);
  }, [state, elapsedSinceSync]);

  // When countdown reaches 0 locally, poll server immediately to receive Q1
  useEffect(() => {
    if (state?.sessionStatus === "countdown" && countdownMs === 0) {
      const t = setTimeout(fetchState, 300);
      return () => clearTimeout(t);
    }
  }, [state?.sessionStatus, countdownMs, fetchState]);

  // When question timer hits 0, ask server to advance (server also auto-advances authoritatively)
  useEffect(() => {
    if (
      state?.authenticated &&
      state.sessionStatus === "active" &&
      state.currentQuestion &&
      questionRemainingMs === 0 &&
      autoTimeoutFiredForQ.current !== state.currentQuestion.id
    ) {
      autoTimeoutFiredForQ.current = state.currentQuestion.id;
      const t = setTimeout(fetchState, 400);
      return () => clearTimeout(t);
    }
  }, [state, questionRemainingMs, fetchState]);

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    setJoining(true);
    setError(null);
    try {
      const res = await fetch(`/api/session/${code}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: displayName.trim(),
          webcamConsented,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not join room.");
        setJoining(false);
        return;
      }
      await fetchState();
    } catch {
      setError("Network error while joining room.");
    } finally {
      setJoining(false);
    }
  };

  const handleSubmitAnswer = async () => {
    if (!state?.currentQuestion || selectedOption === null || submittingAnswer) return;
    setSubmittingAnswer(true);
    setError(null);
    try {
      const res = await fetch(`/api/session/${code}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionId: state.currentQuestion.id,
          selectedOptionIndex: selectedOption,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not submit answer.");
      }
      await fetchState();
    } catch {
      setError("Network error while submitting answer.");
    } finally {
      setSubmittingAnswer(false);
    }
  };

  const enterFullscreenNow = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Browser may block without direct user gesture
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <XCircle className="mx-auto mb-3 h-10 w-10 text-rose-500" />
          <h1 className="text-lg font-bold">Room Unavailable</h1>
          <p className="mt-2 text-sm text-slate-500">{error || "Room code not found."}</p>
          <Link
            href="/"
            className="mt-5 inline-block rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white"
          >
            Back Home
          </Link>
        </div>
      </div>
    );
  }

  const p = state.participant;

  // 1. Join Form (Unauthenticated)
  if (!state.authenticated || !p) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-8 dark:bg-slate-950">
        <div className="mx-auto flex max-w-lg items-center justify-between pb-6">
          <Link href="/" className="text-sm font-semibold text-indigo-600 dark:text-indigo-400">
            &larr; ProctorLive
          </Link>
          <ThemeToggle />
        </div>

        <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="rounded-lg bg-indigo-100 px-3 py-1 font-mono text-sm font-bold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
              ROOM {state.roomCode}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Users className="h-4 w-4" />
              {state.joinedCount}/{state.maxParticipants} joined
            </span>
          </div>

          <h1 className="mt-4 text-2xl font-bold">{state.quiz.title}</h1>
          {state.quiz.description && (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {state.quiz.description}
            </p>
          )}

          <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center text-xs dark:bg-slate-950">
            <div>
              <p className="text-slate-400">Questions</p>
              <p className="mt-0.5 font-bold">{state.quiz.totalQuestions}</p>
            </div>
            <div>
              <p className="text-slate-400">Per Question</p>
              <p className="mt-0.5 font-bold">{state.quiz.perQuestionSeconds}s</p>
            </div>
            <div>
              <p className="text-slate-400">Total Time</p>
              <p className="mt-0.5 font-bold">
                {Math.round(state.quiz.totalDurationSeconds / 60)}m
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            <p className="font-bold">Proctoring Rules</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              <li>Fullscreen mode is mandatory during the test.</li>
              <li>Switching tabs, blurring the window, or exiting fullscreen logs a strike.</li>
              <li>Warnings on Strike 1 & 2; automatic submission & lock on Strike 3.</li>
              <li>One question at a time; no going back; copy/paste & DevTools disabled.</li>
            </ul>
          </div>

          <form onSubmit={handleJoin} className="mt-5 space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium">Your Display Name</label>
              <input
                type="text"
                required
                maxLength={60}
                placeholder="Enter your full name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            {state.quiz.allowWebcamProctoring && (
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
                <input
                  type="checkbox"
                  checked={webcamConsented}
                  onChange={(e) => setWebcamConsented(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-indigo-600"
                />
                <span>
                  <strong className="inline-flex items-center gap-1">
                    <Camera className="h-3.5 w-3.5" />
                    Optional Webcam Proctoring Consent:
                  </strong>{" "}
                  I consent to periodic camera snapshots (every 45s) for host verification.
                </span>
              </label>
            )}

            {error && (
              <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={joining}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              {joining && <Loader2 className="h-4 w-4 animate-spin" />}
              Join Waiting Lobby
            </button>
          </form>
        </div>
      </div>
    );
  }

  // 2. Kicked Screen
  if (p.status === "kicked") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
        <div className="max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm dark:border-rose-900 dark:bg-slate-900">
          <XCircle className="mx-auto mb-3 h-12 w-12 text-rose-600" />
          <h1 className="text-xl font-bold">Removed from Session</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            The host removed your participant session ({p.displayName}) from room {state.roomCode}.
          </p>
        </div>
      </div>
    );
  }

  // 3. Finished / Auto-Submitted / Session Ended -> Results + Live Leaderboard
  if (
    p.status === "finished" ||
    p.status === "auto_submitted" ||
    state.sessionStatus === "finished"
  ) {
    const myRank = state.leaderboard?.find((e) => e.participantId === p.id)?.rank;
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-8 dark:bg-slate-950">
        <div className="mx-auto max-w-4xl space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-6 w-6 text-indigo-600" />
              <span className="font-bold">{state.quiz.title}</span>
            </div>
            <ThemeToggle />
          </div>

          {/* Score Summary */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span
                  className={`inline-block rounded-full px-3 py-1 text-xs font-bold uppercase ${
                    p.status === "auto_submitted"
                      ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                      : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                  }`}
                >
                  {p.status === "auto_submitted"
                    ? "Auto-Submitted (3 Violations)"
                    : "Submitted"}
                </span>
                <h1 className="mt-2 text-2xl font-extrabold">{p.displayName}</h1>
              </div>

              <div className="flex gap-6 text-center">
                <div>
                  <p className="text-xs uppercase text-slate-400">Score</p>
                  <p className="font-mono text-3xl font-extrabold text-indigo-600 dark:text-indigo-400">
                    {p.score}
                  </p>
                </div>
                <div>
                  <p className="text-xs uppercase text-slate-400">Correct</p>
                  <p className="font-mono text-3xl font-extrabold">
                    {p.correctCount}/{state.quiz.totalQuestions}
                  </p>
                </div>
                {myRank && (
                  <div>
                    <p className="text-xs uppercase text-slate-400">Rank</p>
                    <p className="font-mono text-3xl font-extrabold text-amber-500">
                      #{myRank}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Live Leaderboard */}
          {state.leaderboard && (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <Trophy className="h-5 w-5 text-amber-500" />
                <h2 className="text-base font-bold">Live Leaderboard</h2>
              </div>
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950">
                  <tr>
                    <th className="px-4 py-2.5">Rank</th>
                    <th className="px-4 py-2.5">Participant</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {state.leaderboard.map((entry) => (
                    <tr
                      key={entry.participantId}
                      className={
                        entry.participantId === p.id
                          ? "bg-indigo-50/70 font-semibold dark:bg-indigo-950/30"
                          : ""
                      }
                    >
                      <td className="px-4 py-2.5 font-mono">#{entry.rank}</td>
                      <td className="px-4 py-2.5">
                        {entry.displayName} {entry.participantId === p.id && "(You)"}
                      </td>
                      <td className="px-4 py-2.5 text-xs uppercase text-slate-500">
                        {entry.status}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold">
                        {entry.score}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Question Breakdown */}
          {state.resultsBreakdown && (
            <div className="space-y-3">
              <h2 className="text-base font-bold">Your Answer Breakdown</h2>
              {state.resultsBreakdown.map((item) => (
                <div
                  key={item.questionId}
                  className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold">
                      Q{item.index}. {item.prompt}
                    </p>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        item.isCorrect
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                      }`}
                    >
                      +{item.pointsAwarded}/{item.points}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs">
                    <span className="text-slate-500">
                      Your answer:{" "}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {item.timedOut
                          ? "Timed Out"
                          : item.selectedText || "No selection"}
                      </strong>
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      Correct: <strong>{item.correctText}</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 4. Waiting Lobby / Countdown / Paused
  if (
    state.sessionStatus === "waiting" ||
    state.sessionStatus === "countdown" ||
    state.sessionStatus === "paused"
  ) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold dark:bg-slate-800">
              ROOM {state.roomCode}
            </span>
            <ThemeToggle />
          </div>

          {state.sessionStatus === "countdown" ? (
            <>
              <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">
                Quiz Starting Simultaneously
              </p>
              <div className="my-5 font-mono text-6xl font-black text-indigo-600 dark:text-indigo-400">
                {Math.max(1, Math.ceil(countdownMs / 1000))}
              </div>
              <p className="text-sm text-slate-500">
                Click below to enter fullscreen right as the test begins.
              </p>
              <button
                type="button"
                onClick={enterFullscreenNow}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white"
              >
                <Maximize2 className="h-4 w-4" />
                Enter Fullscreen Now
              </button>
            </>
          ) : state.sessionStatus === "paused" ? (
            <>
              <PauseCircle className="mx-auto mb-3 h-12 w-12 text-amber-500" />
              <h1 className="text-xl font-bold">Quiz Paused by Host</h1>
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                All timers are frozen. Stay on this page until the host resumes.
              </p>
            </>
          ) : (
            <>
              <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-indigo-600" />
              <h1 className="text-xl font-bold">Waiting Lobby</h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Joined as <strong>{p.displayName}</strong>
              </p>
              <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-4 py-2 text-sm font-bold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                <Users className="h-4 w-4" />
                {state.joinedCount} / {state.maxParticipants} Participants Joined
              </div>
              <p className="mt-4 text-xs text-slate-400">
                The test will start automatically when the host presses Start.
              </p>
              <button
                type="button"
                onClick={enterFullscreenNow}
                className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Pre-Enable Fullscreen
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  // 5. Active Proctored Exam Screen
  const q = state.currentQuestion;
  const progressPct = q
    ? Math.round(((q.index + 1) / q.totalQuestions) * 100)
    : 100;
  const qUrgent = questionRemainingMs <= 5000;

  return (
    <ProctorGuard
      active={state.sessionStatus === "active"}
      roomCode={state.roomCode}
      participantId={p.id}
      violationCount={p.violationCount}
      onViolationResponse={(res) => {
        if (res.action === "locked") {
          fetchState();
        } else {
          setState((prev) =>
            prev && prev.participant
              ? {
                  ...prev,
                  participant: {
                    ...prev.participant,
                    violationCount: res.violationCount,
                    status: res.status as ParticipantStatus,
                  },
                }
              : prev
          );
        }
      }}
    >
      <div className="min-h-screen bg-slate-50 px-4 py-6 dark:bg-slate-950">
        <div className="mx-auto max-w-3xl space-y-6">
          {/* Top Proctoring Status Bar */}
          <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3">
              <span className="font-semibold">{p.displayName}</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                  p.violationCount === 0
                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                }`}
              >
                <AlertTriangle className="h-3 w-3" />
                Strikes: {p.violationCount}/3
              </span>
              <WebcamProctor
                enabled={state.quiz.allowWebcamProctoring && p.webcamConsented}
                roomCode={state.roomCode}
              />
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase text-slate-400">
                  Total Left
                </p>
                <p className="font-mono text-sm font-bold">{formatClock(sessionRemainingMs)}</p>
              </div>
              <ThemeToggle />
            </div>
          </header>

          {/* Progress Bar */}
          {q && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>
                  Question {q.index + 1} of {q.totalQuestions}
                </span>
                <span className="inline-flex items-center gap-1 text-slate-400">
                  <Lock className="h-3 w-3" />
                  No going back
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Question Card */}
          {q ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-lg sm:p-8 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-6 flex items-center justify-between gap-4">
                <span className="rounded-lg bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                  {q.points} Points
                </span>
                <div
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 font-mono text-lg font-extrabold ${
                    qUrgent
                      ? "animate-pulse bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                      : "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100"
                  }`}
                >
                  <Clock className="h-4 w-4" />
                  {formatClock(questionRemainingMs)}
                </div>
              </div>

              <h2 className="text-xl font-bold leading-snug sm:text-2xl">{q.prompt}</h2>

              <div className="mt-6 space-y-3">
                {q.options.map((opt) => {
                  const isSelected = selectedOption === opt.index;
                  return (
                    <button
                      key={opt.index}
                      type="button"
                      onClick={() => setSelectedOption(opt.index)}
                      className={`flex w-full items-center gap-3.5 rounded-xl border-2 px-4 py-4 text-left text-base font-medium transition ${
                        isSelected
                          ? "border-indigo-600 bg-indigo-50 text-indigo-950 dark:border-indigo-500 dark:bg-indigo-950/40 dark:text-white"
                          : "border-slate-200 bg-slate-50/70 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-slate-700"
                      }`}
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                          isSelected
                            ? "bg-indigo-600 text-white"
                            : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {String.fromCharCode(65 + opt.index)}
                      </span>
                      <span className="flex-1">{opt.text}</span>
                      {isSelected && <CheckCircle2 className="h-5 w-5 text-indigo-600" />}
                    </button>
                  );
                })}
              </div>

              {error && (
                <p className="mt-4 rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                  {error}
                </p>
              )}

              <div className="mt-7 flex justify-end">
                <button
                  type="button"
                  disabled={selectedOption === null || submittingAnswer}
                  onClick={handleSubmitAnswer}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submittingAnswer && <Loader2 className="h-4 w-4 animate-spin" />}
                  {q.index + 1 === q.totalQuestions ? "Submit & Finish Quiz" : "Submit & Next"}
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
              <Loader2 className="mx-auto h-8 w-8 animate-spin text-indigo-600" />
              <p className="mt-3 text-sm text-slate-500">Syncing next question...</p>
            </div>
          )}
        </div>
      </div>
    </ProctorGuard>
  );
}
