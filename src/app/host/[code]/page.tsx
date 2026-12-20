"use client";

import { ThemeToggle } from "@/components/ThemeToggle";
import { getSupabaseBrowser } from "@/lib/supabase-browser";
import { LeaderboardEntry, ParticipantStatus, SessionStatus, ViolationRow } from "@/lib/types";
import {
  AlertTriangle,
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  Eye,
  Flag,
  Loader2,
  Pause,
  Play,
  Plus,
  Square,
  Trophy,
  UserX,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

interface HostParticipant {
  id: string;
  displayName: string;
  ipAddress: string;
  status: ParticipantStatus;
  currentQuestionIndex: number;
  violationCount: number;
  score: number;
  correctCount: number;
  duplicateFlag: boolean;
  duplicateReason: string | null;
  webcamConsented: boolean;
  joinedAt: string;
  lastSeenAt: string;
  finishedAt: string | null;
}

interface HostSnapshot {
  id: string;
  image_data: string;
  captured_at: string;
}

interface HostDashboardData {
  serverTime: string;
  session: {
    id: string;
    roomCode: string;
    status: SessionStatus;
    maxParticipants: number;
    countdownEndsAt: string | null;
    startedAt: string | null;
    endsAt: string | null;
    pausedAt: string | null;
    extraSeconds: number;
    finishedAt: string | null;
  };
  quiz: {
    id: string;
    title: string;
    description: string | null;
    perQuestionSeconds: number;
    totalDurationSeconds: number;
    allowWebcamProctoring: boolean;
    totalQuestions: number;
  };
  participants: HostParticipant[];
  violationsByParticipant: Record<string, ViolationRow[]>;
  snapshotsByParticipant: Record<string, HostSnapshot[]>;
  leaderboard: LeaderboardEntry[];
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const STATUS_BADGE: Record<ParticipantStatus, string> = {
  waiting: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  flagged: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  finished: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
  auto_submitted: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  kicked: "bg-zinc-200 text-zinc-600 line-through dark:bg-zinc-800 dark:text-zinc-400",
};

export default function HostDashboardPage() {
  const params = useParams<{ code: string }>();
  const code = params.code;

  const [data, setData] = useState<HostDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState("");
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [tab, setTab] = useState<"monitor" | "leaderboard">("monitor");

  const getTokenHeaders = useCallback((): Record<string, string> => {
    if (typeof window === "undefined") return {};
    const saved = localStorage.getItem(`pq_host_token_${code}`);
    return saved ? { "x-host-token": saved } : {};
  }, [code]);

  const fetchDashboard = useCallback(async () => {
    try {
      const res = await fetch(`/api/host/session/${code}`, {
        headers: getTokenHeaders(),
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Unable to load host dashboard.");
        setLoading(false);
        return;
      }
      setData(json as HostDashboardData);
      if (json.serverTime) {
        setClockOffsetMs(new Date(json.serverTime).getTime() - Date.now());
      }
      setError(null);
      setLoading(false);
    } catch {
      setError("Network error while fetching live session state.");
      setLoading(false);
    }
  }, [code, getTokenHeaders]);

  useEffect(() => {
    fetchDashboard();
    const interval = setInterval(fetchDashboard, 4000);
    return () => clearInterval(interval);
  }, [fetchDashboard]);

  useEffect(() => {
    const supabase = getSupabaseBrowser();
    if (!supabase) return;

    const channel = supabase
      .channel(`room:${code}`)
      .on("broadcast", { event: "*" }, () => {
        fetchDashboard();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [code, fetchDashboard]);

  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const remainingMs = useMemo(() => {
    if (!data) return 0;
    const serverNow = nowTick + clockOffsetMs;
    if (data.session.status === "paused" && data.session.endsAt && data.session.pausedAt) {
      return Math.max(
        0,
        new Date(data.session.endsAt).getTime() - new Date(data.session.pausedAt).getTime()
      );
    }
    if (data.session.status === "countdown" && data.session.countdownEndsAt) {
      return Math.max(0, new Date(data.session.countdownEndsAt).getTime() - serverNow);
    }
    if (data.session.endsAt) {
      return Math.max(0, new Date(data.session.endsAt).getTime() - serverNow);
    }
    return data.quiz.totalDurationSeconds * 1000;
  }, [data, nowTick, clockOffsetMs]);

  // Immediately sync when countdown or active timer hits 0
  useEffect(() => {
    if (!data) return;
    if ((data.session.status === "countdown" || data.session.status === "active") && remainingMs === 0) {
      const t = setTimeout(fetchDashboard, 350);
      return () => clearTimeout(t);
    }
  }, [data, remainingMs, fetchDashboard]);

  const sendControl = async (
    action: "start" | "pause" | "resume" | "extend" | "end",
    extraSeconds?: number
  ) => {
    setActionBusy(action);
    try {
      const res = await fetch(`/api/host/session/${code}/control`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getTokenHeaders(),
        },
        body: JSON.stringify({ action, extraSeconds }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(json.error || "Action failed");
      } else {
        await fetchDashboard();
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleKick = async (participantId: string, name: string) => {
    if (!confirm(`Kick "${name}" from this live session?`)) return;
    setActionBusy(`kick:${participantId}`);
    try {
      const res = await fetch(`/api/host/session/${code}/kick`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getTokenHeaders(),
        },
        body: JSON.stringify({ participantId }),
      });
      if (res.ok) {
        await fetchDashboard();
      }
    } finally {
      setActionBusy(null);
    }
  };

  const copyJoinLink = () => {
    const link = `${window.location.origin}/room/${code}`;
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const downloadCsv = async (type: "results" | "violations") => {
    const res = await fetch(`/api/host/session/${code}/export?type=${type}`, {
      headers: getTokenHeaders(),
    });
    if (!res.ok) {
      alert("Failed to export CSV.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `quiz-${code}-${type}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveManualToken = () => {
    if (!manualToken.trim()) return;
    localStorage.setItem(`pq_host_token_${code}`, manualToken.trim());
    setLoading(true);
    fetchDashboard();
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-lg font-bold text-rose-600">Host Access Required</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            {error || "Session could not be loaded."}
          </p>
          <div className="mt-4 space-y-2">
            <input
              type="password"
              placeholder="Paste host token (if opening on another browser)"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={saveManualToken}
                className="flex-1 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white"
              >
                Unlock Console
              </button>
              <Link
                href="/"
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium dark:border-slate-700"
              >
                Home
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activeCount = data.participants.filter((p) => p.status !== "kicked").length;
  const selectedParticipant = data.participants.find((p) => p.id === selectedId) || null;
  const selectedViolations = selectedId ? data.violationsByParticipant[selectedId] || [] : [];
  const selectedSnapshots = selectedId ? data.snapshotsByParticipant[selectedId] || [] : [];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <header className="border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="rounded-lg bg-indigo-600 px-2.5 py-1 font-mono text-sm font-bold tracking-widest text-white">
                {data.session.roomCode}
              </span>
              <h1 className="text-lg font-bold">{data.quiz.title}</h1>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {data.session.status}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {data.quiz.totalQuestions} questions &bull; {data.quiz.perQuestionSeconds}s/question
              &bull; {activeCount}/{data.session.maxParticipants} joined
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={copyJoinLink}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied Join Link" : "Copy Join Link"}
            </button>

            <button
              type="button"
              onClick={() => downloadCsv("results")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Results CSV
            </button>

            <button
              type="button"
              onClick={() => downloadCsv("violations")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Violations CSV
            </button>

            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Control Bar */}
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2.5">
              <Clock className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {data.session.status === "countdown" ? "Starting In" : "Session Time Left"}
                </p>
                <p className="font-mono text-2xl font-bold">{formatDuration(remainingMs)}</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Users className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Participants
                </p>
                <p className="text-2xl font-bold">
                  {activeCount}
                  <span className="text-sm font-normal text-slate-400">
                    /{data.session.maxParticipants}
                  </span>
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {data.session.status === "waiting" && (
              <button
                type="button"
                disabled={actionBusy !== null}
                onClick={() => sendControl("start")}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                Start Quiz (5s Countdown)
              </button>
            )}

            {(data.session.status === "active" || data.session.status === "countdown") && (
              <button
                type="button"
                disabled={actionBusy !== null}
                onClick={() => sendControl("pause")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-400 disabled:opacity-50"
              >
                <Pause className="h-4 w-4" />
                Pause
              </button>
            )}

            {data.session.status === "paused" && (
              <button
                type="button"
                disabled={actionBusy !== null}
                onClick={() => sendControl("resume")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                Resume
              </button>
            )}

            {(data.session.status === "active" || data.session.status === "paused") && (
              <>
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={() => sendControl("extend", 60)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  1m Time
                </button>
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={() => sendControl("extend", 180)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  3m Time
                </button>
              </>
            )}

            {data.session.status !== "finished" && (
              <button
                type="button"
                disabled={actionBusy !== null}
                onClick={() => {
                  if (confirm("End the quiz immediately for all participants?")) {
                    sendControl("end");
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                <Square className="h-3.5 w-3.5" />
                End Quiz
              </button>
            )}
          </div>
        </section>

        {/* View Switcher */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab("monitor")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              tab === "monitor"
                ? "bg-indigo-600 text-white"
                : "border border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            <Users className="h-4 w-4" />
            Live Monitor ({data.participants.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("leaderboard")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              tab === "leaderboard"
                ? "bg-indigo-600 text-white"
                : "border border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            <Trophy className="h-4 w-4" />
            Live Leaderboard
          </button>
        </div>

        {tab === "monitor" ? (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                  <tr>
                    <th className="px-4 py-3">Participant</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Question</th>
                    <th className="px-4 py-3">Violations</th>
                    <th className="px-4 py-3">Score</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {data.participants.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        Waiting for participants to join room{" "}
                        <span className="font-mono font-bold">{data.session.roomCode}</span>...
                      </td>
                    </tr>
                  ) : (
                    data.participants.map((p) => {
                      const qLabel =
                        p.status === "finished" || p.status === "auto_submitted"
                          ? `${data.quiz.totalQuestions} / ${data.quiz.totalQuestions}`
                          : p.status === "waiting"
                          ? "Lobby"
                          : `Q ${Math.min(p.currentQuestionIndex + 1, data.quiz.totalQuestions)} / ${data.quiz.totalQuestions}`;

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3">
                            <div className="font-semibold">{p.displayName}</div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span>IP: {p.ipAddress}</span>
                              {p.duplicateFlag && (
                                <span
                                  title={p.duplicateReason || "Duplicate IP or login attempt"}
                                  className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                >
                                  <Flag className="h-3 w-3" />
                                  Duplicate/IP Flag
                                </span>
                              )}
                              {p.webcamConsented && (
                                <span className="inline-flex items-center gap-1 rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                                  <Camera className="h-3 w-3" />
                                  Cam
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                STATUS_BADGE[p.status]
                              }`}
                            >
                              {p.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-medium">{qLabel}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                p.violationCount === 0
                                  ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                  : p.violationCount >= 3
                                  ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                  : "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                              }`}
                            >
                              {p.violationCount > 0 && <AlertTriangle className="h-3 w-3" />}
                              {p.violationCount} / 3
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono font-bold">
                            {p.score}{" "}
                            <span className="text-xs font-normal text-slate-400">
                              ({p.correctCount}✓)
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedId(p.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Inspect
                              </button>
                              {p.status !== "kicked" && (
                                <button
                                  type="button"
                                  disabled={actionBusy === `kick:${p.id}`}
                                  onClick={() => handleKick(p.id, p.displayName)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/40"
                                >
                                  <UserX className="h-3.5 w-3.5" />
                                  Kick
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Participant</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Correct</th>
                  <th className="px-4 py-3">Violations</th>
                  <th className="px-4 py-3 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.leaderboard.map((entry) => (
                  <tr key={entry.participantId}>
                    <td className="px-4 py-3 font-mono font-bold">#{entry.rank}</td>
                    <td className="px-4 py-3 font-semibold">{entry.displayName}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_BADGE[entry.status]
                        }`}
                      >
                        {entry.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {entry.correctCount} / {entry.totalQuestions}
                    </td>
                    <td className="px-4 py-3">{entry.violationCount}</td>
                    <td className="px-4 py-3 text-right font-mono text-base font-bold">
                      {entry.score}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </main>

      {/* Participant Inspector Modal */}
      {selectedParticipant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="text-lg font-bold">{selectedParticipant.displayName}</h2>
                <p className="text-xs text-slate-500">
                  IP: {selectedParticipant.ipAddress} &bull; Status: {selectedParticipant.status}
                </p>
                {selectedParticipant.duplicateReason && (
                  <p className="mt-1 rounded bg-rose-50 px-2 py-1 text-xs font-medium text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                    Flag: {selectedParticipant.duplicateReason}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-6">
              <div>
                <h3 className="mb-2 text-sm font-bold">
                  Violation Log ({selectedViolations.length})
                </h3>
                {selectedViolations.length === 0 ? (
                  <p className="text-xs text-slate-500">No violations recorded.</p>
                ) : (
                  <ul className="space-y-2">
                    {selectedViolations.map((v) => (
                      <li
                        key={v.id}
                        className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950"
                      >
                        <div>
                          <span className="font-bold text-rose-600">Strike {v.strike_number}:</span>{" "}
                          <span className="font-semibold">{v.violation_type}</span>
                          {v.details && <span className="text-slate-500"> — {v.details}</span>}
                        </div>
                        <span className="font-mono text-[11px] text-slate-400">
                          {new Date(v.occurred_at).toLocaleTimeString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {data.quiz.allowWebcamProctoring && (
                <div>
                  <h3 className="mb-2 text-sm font-bold">
                    Webcam Snapshots ({selectedSnapshots.length})
                  </h3>
                  {selectedSnapshots.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {selectedParticipant.webcamConsented
                        ? "No snapshots received yet."
                        : "Participant did not consent to webcam snapshots."}
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {selectedSnapshots.map((snap) => (
                        <div
                          key={snap.id}
                          className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={snap.image_data}
                            alt="Proctor snapshot"
                            className="h-28 w-full object-cover"
                          />
                          <p className="bg-slate-50 px-2 py-1 text-center font-mono text-[10px] text-slate-500 dark:bg-slate-950">
                            {new Date(snap.captured_at).toLocaleTimeString()}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
