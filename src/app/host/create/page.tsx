"use client";

import { ThemeToggle } from "@/components/ThemeToggle";
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

interface QuestionDraft {
  prompt: string;
  options: string[];
  correctOption: number;
  points: number;
}

const SAMPLE_QUESTIONS: QuestionDraft[] = [
  {
    prompt: "Which HTTP status code indicates a conflict such as a duplicate active session?",
    options: ["200 OK", "401 Unauthorized", "409 Conflict", "502 Bad Gateway"],
    correctOption: 2,
    points: 10,
  },
  {
    prompt: "In a proctored quiz, why must answer grading happen exclusively on the server?",
    options: [
      "To reduce CSS bundle size",
      "So correct answers are never exposed in client memory or network payloads",
      "To allow users to edit answers offline",
      "Because browsers cannot compare integers",
    ],
    correctOption: 1,
    points: 10,
  },
  {
    prompt: "Which browser event fires when a participant switches to another tab or minimizes the window?",
    options: ["visibilitychange", "resize", "DOMContentLoaded", "wheel"],
    correctOption: 0,
    points: 10,
  },
  {
    prompt: "What does seeding a Fisher-Yates shuffle with a participant's ID guarantee?",
    options: [
      "All participants see identical order",
      "Refreshing preserves the participant's unique order while differing across peers",
      "Timers run faster on mobile",
      "Database indexes are skipped",
    ],
    correctOption: 1,
    points: 10,
  },
  {
    prompt: "What does Row Level Security (RLS) in Postgres prevent?",
    options: [
      "Unauthorized direct row reads/writes through public API keys",
      "Tailwind dark mode toggling",
      "WebSocket heartbeats",
      "Next.js static compilation",
    ],
    correctOption: 0,
    points: 10,
  },
];

export default function CreateQuizPage() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [perQuestionSeconds, setPerQuestionSeconds] = useState(30);
  const [totalDurationMinutes, setTotalDurationMinutes] = useState(10);
  const [maxParticipants, setMaxParticipants] = useState(30);
  const [allowWebcamProctoring, setAllowWebcamProctoring] = useState(false);
  const [questions, setQuestions] = useState<QuestionDraft[]>([
    { prompt: "", options: ["", "", "", ""], correctOption: 0, points: 10 },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSample = () => {
    setTitle("Full-Stack & Security Readiness Check");
    setDescription("Live proctored assessment with randomized questions and 3-strike policy.");
    setPerQuestionSeconds(25);
    setTotalDurationMinutes(5);
    setQuestions(SAMPLE_QUESTIONS.map((q) => ({ ...q, options: [...q.options] })));
    setError(null);
  };

  const addQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      { prompt: "", options: ["", "", "", ""], correctOption: 0, points: 10 },
    ]);
  };

  const removeQuestion = (idx: number) => {
    if (questions.length <= 1) return;
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateQuestion = (idx: number, patch: Partial<QuestionDraft>) => {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const updateOption = (qIdx: number, optIdx: number, value: string) => {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== qIdx) return q;
        const nextOpts = [...q.options];
        nextOpts[optIdx] = value;
        return { ...q, options: nextOpts };
      })
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/quizzes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description,
          perQuestionSeconds: Number(perQuestionSeconds),
          totalDurationSeconds: Math.round(Number(totalDurationMinutes) * 60),
          maxParticipants: Number(maxParticipants),
          allowWebcamProctoring,
          questions,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to create quiz.");
        setSubmitting(false);
        return;
      }

      if (data.hostToken && data.roomCode) {
        localStorage.setItem(`pq_host_token_${data.roomCode}`, data.hostToken);
      }

      router.push(`/host/${data.roomCode}`);
    } catch {
      setError("Network error while creating quiz.");
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <header className="border-b border-slate-200 bg-white/80 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Home
            </Link>
            <h1 className="text-lg font-bold">Create Proctored Quiz</h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadSample}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Load Sample Quiz
            </button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <form onSubmit={handleSubmit} className="space-y-8">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h2 className="mb-4 text-base font-bold">Quiz Settings</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Quiz Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. GDG Technical Screening Round 1"
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Instructions shown in the waiting lobby"
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Per-Question Time Limit (seconds)
                </label>
                <input
                  type="number"
                  min={5}
                  max={600}
                  required
                  value={perQuestionSeconds}
                  onChange={(e) => setPerQuestionSeconds(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Total Duration (minutes)
                </label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  required
                  value={totalDurationMinutes}
                  onChange={(e) => setTotalDurationMinutes(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Max Participants (1–30)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  required
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex items-center gap-2.5">
                  <Camera className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  <div>
                    <p className="text-sm font-medium">Optional Webcam Snapshots</p>
                    <p className="text-xs text-slate-500">
                      With explicit participant consent (every 45s)
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={allowWebcamProctoring}
                  onChange={(e) => setAllowWebcamProctoring(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">
                Questions ({questions.length})
              </h2>
              <button
                type="button"
                onClick={addQuestion}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                Add Question
              </button>
            </div>

            {questions.map((q, qIdx) => (
              <div
                key={qIdx}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="mb-4 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    Question {qIdx + 1}
                  </span>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-xs text-slate-500">
                      Points:
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={q.points}
                        onChange={(e) =>
                          updateQuestion(qIdx, { points: Number(e.target.value) })
                        }
                        className="w-16 rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </label>
                    {questions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeQuestion(qIdx)}
                        className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        title="Remove question"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                <textarea
                  rows={2}
                  required
                  placeholder="Enter question prompt..."
                  value={q.prompt}
                  onChange={(e) => updateQuestion(qIdx, { prompt: e.target.value })}
                  className="mb-4 w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                />

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {q.options.map((opt, oIdx) => (
                    <div
                      key={oIdx}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 ${
                        q.correctOption === oIdx
                          ? "border-emerald-500 bg-emerald-50/50 dark:border-emerald-600 dark:bg-emerald-950/20"
                          : "border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`correct-${qIdx}`}
                        checked={q.correctOption === oIdx}
                        onChange={() => updateQuestion(qIdx, { correctOption: oIdx })}
                        className="h-4 w-4 accent-emerald-600"
                        title="Mark as correct option"
                      />
                      <input
                        type="text"
                        required
                        placeholder={`Option ${String.fromCharCode(65 + oIdx)}`}
                        value={opt}
                        onChange={(e) => updateOption(qIdx, oIdx, e.target.value)}
                        className="w-full bg-transparent text-sm outline-none"
                      />
                      {q.correctOption === oIdx && (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition hover:bg-indigo-500 disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              Create Room & Open Host Console
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
