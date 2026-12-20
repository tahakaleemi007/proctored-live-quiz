"use client";

import { ThemeToggle } from "@/components/ThemeToggle";
import {
  ArrowRight,
  Lock,
  PlusCircle,
  Radio,
  ShieldCheck,
  Timer,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

export default function HomePage() {
  const router = useRouter();
  const [roomCode, setRoomCode] = useState("");
  const [hostCode, setHostCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleJoinRoom = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = roomCode.replace(/\D/g, "").slice(0, 6);
    if (cleaned.length !== 6) {
      setError("Please enter a valid 6-digit room code.");
      return;
    }
    setError(null);
    router.push(`/room/${cleaned}`);
  };

  const handleOpenHost = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = hostCode.replace(/\D/g, "").slice(0, 6);
    if (cleaned.length !== 6) return;
    router.push(`/host/${cleaned}`);
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-white to-indigo-50/40 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/20">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-600/20">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <span className="text-lg font-bold tracking-tight">ProctorLive</span>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Synchronized Real-Time Quiz Engine
            </p>
          </div>
        </div>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pt-10">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
          <div className="space-y-6 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/60 dark:text-indigo-300">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              Up to 30 concurrent participants per live room
            </div>

            <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl dark:text-white">
              Proctored Live Quizzes,{" "}
              <span className="text-indigo-600 dark:text-indigo-400">
                Server-Synced & Tamper-Resistant.
              </span>
            </h1>

            <p className="text-base leading-relaxed text-slate-600 dark:text-slate-300">
              Run high-stakes assessments where every participant starts together on an
              authoritative server clock. Correct answers never touch the browser, questions
              and options are uniquely shuffled per participant, and 3-strike proctoring
              locks down tab switches and fullscreen exits automatically.
            </p>

            <div className="grid gap-3 pt-2 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white/80 p-4 dark:border-slate-800 dark:bg-slate-900/70">
                <Timer className="mb-2 h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-sm font-semibold">Server-Controlled Timers</h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Refreshing never resets your clock. Pause, extend, or end globally in real time.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white/80 p-4 dark:border-slate-800 dark:bg-slate-900/70">
                <Lock className="mb-2 h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold">Zero Answer Leakage</h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  One question at a time, seeded per-user shuffling, and 100% server-side grading.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-5 lg:col-span-6">
            {/* Participant Join Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/50 dark:border-slate-800 dark:bg-slate-900 dark:shadow-none">
              <div className="mb-4 flex items-center gap-2">
                <Users className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                <h2 className="text-xl font-bold">Join as Participant</h2>
              </div>

              <form onSubmit={handleJoinRoom} className="space-y-4">
                <div>
                  <label
                    htmlFor="room-code"
                    className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    6-Digit Room Code
                  </label>
                  <input
                    id="room-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="e.g. 482910"
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-center text-2xl font-bold tracking-[0.35em] text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>

                {error && (
                  <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600 dark:bg-rose-950/50 dark:text-rose-300">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                >
                  Enter Room
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            </div>

            {/* Host Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold">Host / Proctor Console</h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Create a new live assessment or resume monitoring an active room.
                  </p>
                </div>
                <Link
                  href="/host/create"
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
                >
                  <PlusCircle className="h-4 w-4" />
                  Create Quiz
                </Link>
              </div>

              <form onSubmit={handleOpenHost} className="mt-4 flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="Resume host room code..."
                  value={hostCode}
                  onChange={(e) => setHostCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
                <button
                  type="submit"
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Open Dashboard
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
