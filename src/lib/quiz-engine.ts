import { SupabaseClient } from "@supabase/supabase-js";
import { getParticipantQuestionOrder, getShuffledOptions } from "./shuffle";
import {
  ClientQuestionPayload,
  LeaderboardEntry,
  ParticipantRow,
  QuestionRow,
  QuizRow,
  SessionRow,
} from "./types";

/**
 * Small network transit grace window (1500ms) for answers submitted right at 0s.
 * Still strictly server-checked so clients cannot arbitrarily delay submissions.
 */
export const SUBMISSION_GRACE_MS = 1500;
export const COUNTDOWN_SECONDS = 5;

export function computeDeadlineIso(
  startMs: number,
  perQuestionSeconds: number,
  sessionEndsAtIso: string | null
): string {
  const qEndMs = startMs + perQuestionSeconds * 1000;
  if (!sessionEndsAtIso) return new Date(qEndMs).toISOString();
  const sEndMs = new Date(sessionEndsAtIso).getTime();
  return new Date(Math.min(qEndMs, sEndMs)).toISOString();
}

export function gradeShuffledAnswer(params: {
  question: QuestionRow;
  participantId: string;
  selectedShuffledIndex: number;
}): {
  selectedOriginalIndex: number;
  isCorrect: boolean;
  pointsAwarded: number;
} {
  const shuffled = getShuffledOptions(
    params.question.options,
    params.participantId,
    params.question.id
  );
  const match = shuffled.find((o) => o.shuffledIndex === params.selectedShuffledIndex);
  if (!match) {
    throw new Error("INVALID_OPTION_INDEX");
  }
  const isCorrect = match.originalIndex === params.question.correct_option;
  return {
    selectedOriginalIndex: match.originalIndex,
    isCorrect,
    pointsAwarded: isCorrect ? params.question.points : 0,
  };
}

export function buildClientQuestion(
  orderedQuestions: readonly QuestionRow[],
  index: number,
  participantId: string
): ClientQuestionPayload | null {
  if (index < 0 || index >= orderedQuestions.length) return null;
  const q = orderedQuestions[index];
  const shuffledOptions = getShuffledOptions(q.options, participantId, q.id);
  return {
    id: q.id,
    index,
    totalQuestions: orderedQuestions.length,
    prompt: q.prompt,
    options: shuffledOptions.map((o) => ({
      index: o.shuffledIndex,
      text: o.text,
    })),
    points: q.points,
  };
}

export function buildLeaderboard(
  participants: readonly ParticipantRow[],
  totalQuestions: number
): LeaderboardEntry[] {
  const eligible = participants.filter((p) => p.status !== "kicked");
  const sorted = [...eligible].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.correct_count !== a.correct_count) return b.correct_count - a.correct_count;
    if (a.violation_count !== b.violation_count) return a.violation_count - b.violation_count;
    const aFin = a.finished_at ? new Date(a.finished_at).getTime() : Number.MAX_SAFE_INTEGER;
    const bFin = b.finished_at ? new Date(b.finished_at).getTime() : Number.MAX_SAFE_INTEGER;
    if (aFin !== bFin) return aFin - bFin;
    return new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime();
  });

  return sorted.map((p, idx) => ({
    rank: idx + 1,
    participantId: p.id,
    displayName: p.display_name,
    score: p.score,
    correctCount: p.correct_count,
    totalQuestions,
    status: p.status,
    violationCount: p.violation_count,
    finishedAt: p.finished_at,
  }));
}

/**
 * Transitions session status based on authoritative server clock:
 * - countdown -> active once countdown_ends_at has passed
 * - active -> finished once ends_at has passed (also finishes remaining participants)
 */
export async function syncSessionClock(
  supabase: SupabaseClient,
  session: SessionRow
): Promise<SessionRow> {
  const nowMs = Date.now();
  let current = session;

  if (
    current.status === "countdown" &&
    current.countdown_ends_at &&
    nowMs >= new Date(current.countdown_ends_at).getTime()
  ) {
    const { data: updated } = await supabase
      .from("sessions")
      .update({ status: "active" })
      .eq("id", current.id)
      .eq("status", "countdown")
      .select("*")
      .single();
    if (updated) current = updated as SessionRow;
  }

  if (
    current.status === "active" &&
    current.ends_at &&
    nowMs >= new Date(current.ends_at).getTime()
  ) {
    const finishedAt = current.ends_at;
    const { data: updated } = await supabase
      .from("sessions")
      .update({ status: "finished", finished_at: finishedAt })
      .eq("id", current.id)
      .eq("status", "active")
      .select("*")
      .single();
    if (updated) {
      current = updated as SessionRow;
      await supabase
        .from("participants")
        .update({ status: "finished", finished_at: finishedAt })
        .eq("session_id", current.id)
        .in("status", ["waiting", "active", "flagged"]);
    }
  }

  return current;
}

/**
 * Synchronizes a single participant's progress with the authoritative server clock:
 * - Initializes first question timing when session turns active
 * - Auto-advances through expired per-question deadlines (recording timed_out answers)
 * - Finishes the participant when all questions or total session duration expires
 */
export async function syncParticipantProgress(params: {
  supabase: SupabaseClient;
  session: SessionRow;
  quiz: QuizRow;
  questions: readonly QuestionRow[];
  participant: ParticipantRow;
}): Promise<ParticipantRow> {
  const { supabase, session, quiz, questions } = params;
  let participant = params.participant;

  if (
    participant.status === "kicked" ||
    participant.status === "finished" ||
    participant.status === "auto_submitted"
  ) {
    return participant;
  }

  if (session.status === "finished") {
    const finishedAt = session.finished_at || new Date().toISOString();
    const { data } = await supabase
      .from("participants")
      .update({ status: "finished", finished_at: finishedAt })
      .eq("id", participant.id)
      .select("*")
      .single();
    return (data as ParticipantRow) || participant;
  }

  if (session.status !== "active") {
    return participant;
  }

  const orderedQuestions = getParticipantQuestionOrder(questions, participant.id);
  const nowMs = Date.now();

  // Initialize question 0 if participant hasn't started yet
  if (participant.status === "waiting" || !participant.question_started_at) {
    const startMs = session.started_at
      ? Math.max(new Date(session.started_at).getTime(), new Date(participant.joined_at).getTime())
      : nowMs;
    const clampedStartMs = Math.min(startMs, nowMs);
    const deadlineIso = computeDeadlineIso(
      clampedStartMs,
      quiz.per_question_seconds,
      session.ends_at
    );
    const nextStatus = participant.duplicate_flag ? "flagged" : "active";

    const { data } = await supabase
      .from("participants")
      .update({
        status: nextStatus,
        current_question_index: 0,
        question_started_at: new Date(clampedStartMs).toISOString(),
        question_deadline_at: deadlineIso,
        last_seen_at: new Date(nowMs).toISOString(),
      })
      .eq("id", participant.id)
      .select("*")
      .single();

    if (data) participant = data as ParticipantRow;
  }

  // Advance through any expired questions without resetting timers on refresh
  while (
    (participant.status === "active" || participant.status === "flagged") &&
    participant.current_question_index < orderedQuestions.length &&
    participant.question_deadline_at &&
    nowMs > new Date(participant.question_deadline_at).getTime() + SUBMISSION_GRACE_MS
  ) {
    const currentQ = orderedQuestions[participant.current_question_index];
    const expiredAtMs = new Date(participant.question_deadline_at).getTime();

    await supabase.from("answers").upsert(
      {
        session_id: session.id,
        participant_id: participant.id,
        question_id: currentQ.id,
        question_order_index: participant.current_question_index,
        selected_shuffled_index: null,
        selected_original_index: null,
        is_correct: false,
        points_awarded: 0,
        timed_out: true,
        answered_at: new Date(expiredAtMs).toISOString(),
      },
      { onConflict: "participant_id,question_id", ignoreDuplicates: true }
    );

    const nextIndex = participant.current_question_index + 1;
    const sessionEndMs = session.ends_at ? new Date(session.ends_at).getTime() : Number.MAX_SAFE_INTEGER;

    if (nextIndex >= orderedQuestions.length || expiredAtMs >= sessionEndMs) {
      const { data } = await supabase
        .from("participants")
        .update({
          current_question_index: Math.min(nextIndex, orderedQuestions.length),
          status: "finished",
          finished_at: new Date(Math.min(expiredAtMs, sessionEndMs)).toISOString(),
          last_seen_at: new Date(nowMs).toISOString(),
        })
        .eq("id", participant.id)
        .select("*")
        .single();
      if (data) participant = data as ParticipantRow;
      break;
    }

    const nextDeadlineIso = computeDeadlineIso(
      expiredAtMs,
      quiz.per_question_seconds,
      session.ends_at
    );

    const { data } = await supabase
      .from("participants")
      .update({
        current_question_index: nextIndex,
        question_started_at: new Date(expiredAtMs).toISOString(),
        question_deadline_at: nextDeadlineIso,
        last_seen_at: new Date(nowMs).toISOString(),
      })
      .eq("id", participant.id)
      .select("*")
      .single();
    if (data) participant = data as ParticipantRow;
    else break;
  }

  return participant;
}
