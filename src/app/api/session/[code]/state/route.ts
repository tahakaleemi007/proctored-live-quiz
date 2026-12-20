import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedParticipant, getSessionAndQuizByCode } from "@/lib/auth";
import {
  buildClientQuestion,
  buildLeaderboard,
  syncParticipantProgress,
  syncSessionClock,
} from "@/lib/quiz-engine";
import { getParticipantQuestionOrder, getShuffledOptions } from "@/lib/shuffle";
import { getSupabaseAdmin } from "@/lib/supabase-server";
import { ParticipantRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const loaded = await getSessionAndQuizByCode(code);
    if (!loaded) {
      return NextResponse.json({ error: "Room not found." }, { status: 404 });
    }

    const supabase = getSupabaseAdmin();
    const session = await syncSessionClock(supabase, loaded.session);
    const nowMs = Date.now();

    const { count: joinedCount } = await supabase
      .from("participants")
      .select("id", { count: "exact", head: true })
      .eq("session_id", session.id)
      .neq("status", "kicked");

    const participant = await getAuthenticatedParticipant(req, code, session.id);

    // Unauthenticated preview only exposes safe lobby metadata (no questions, answers, or participant names)
    if (!participant) {
      return NextResponse.json({
        authenticated: false,
        serverTime: new Date(nowMs).toISOString(),
        roomCode: session.room_code,
        sessionStatus: session.status,
        joinedCount: joinedCount ?? 0,
        maxParticipants: session.max_participants,
        quiz: {
          title: loaded.quiz.title,
          description: loaded.quiz.description,
          perQuestionSeconds: loaded.quiz.per_question_seconds,
          totalDurationSeconds: loaded.quiz.total_duration_seconds,
          allowWebcamProctoring: loaded.quiz.allow_webcam_proctoring,
          totalQuestions: loaded.questions.length,
        },
      });
    }

    const syncedParticipant = await syncParticipantProgress({
      supabase,
      session,
      quiz: loaded.quiz,
      questions: loaded.questions,
      participant,
    });

    const orderedQuestions = getParticipantQuestionOrder(
      loaded.questions,
      syncedParticipant.id
    );

    const isDone =
      syncedParticipant.status === "finished" ||
      syncedParticipant.status === "auto_submitted" ||
      syncedParticipant.status === "kicked" ||
      session.status === "finished";

    const currentQuestion =
      session.status === "active" && !isDone
        ? buildClientQuestion(
            orderedQuestions,
            syncedParticipant.current_question_index,
            syncedParticipant.id
          )
        : null;

    const countdownRemainingMs =
      session.status === "countdown" && session.countdown_ends_at
        ? Math.max(0, new Date(session.countdown_ends_at).getTime() - nowMs)
        : 0;

    const sessionRemainingMs =
      session.status === "paused" && session.ends_at && session.paused_at
        ? Math.max(0, new Date(session.ends_at).getTime() - new Date(session.paused_at).getTime())
        : session.ends_at
        ? Math.max(0, new Date(session.ends_at).getTime() - nowMs)
        : loaded.quiz.total_duration_seconds * 1000;

    const questionRemainingMs =
      session.status === "paused" && syncedParticipant.question_deadline_at && session.paused_at
        ? Math.max(
            0,
            new Date(syncedParticipant.question_deadline_at).getTime() -
              new Date(session.paused_at).getTime()
          )
        : syncedParticipant.question_deadline_at
        ? Math.max(0, new Date(syncedParticipant.question_deadline_at).getTime() - nowMs)
        : loaded.quiz.per_question_seconds * 1000;

    let leaderboard = undefined;
    let resultsBreakdown = undefined;

    if (isDone && syncedParticipant.status !== "kicked") {
      const { data: allParticipants } = await supabase
        .from("participants")
        .select("*")
        .eq("session_id", session.id);

      leaderboard = buildLeaderboard(
        (allParticipants || []) as ParticipantRow[],
        loaded.questions.length
      );

      // Only reveal answer breakdown once the participant's attempt is finished/locked
      const { data: submittedAnswers } = await supabase
        .from("answers")
        .select("*")
        .eq("participant_id", syncedParticipant.id);

      const answerByQId = new Map(
        (submittedAnswers || []).map((a) => [a.question_id, a])
      );

      resultsBreakdown = orderedQuestions.map((q, idx) => {
        const ans = answerByQId.get(q.id);
        const shuffled = getShuffledOptions(q.options, syncedParticipant.id, q.id);
        const correctOptionObj = shuffled.find((o) => o.originalIndex === q.correct_option);
        const selectedOptionObj =
          ans?.selected_original_index !== null && ans?.selected_original_index !== undefined
            ? shuffled.find((o) => o.originalIndex === ans.selected_original_index)
            : null;

        return {
          index: idx + 1,
          questionId: q.id,
          prompt: q.prompt,
          points: q.points,
          pointsAwarded: ans?.points_awarded ?? 0,
          isCorrect: Boolean(ans?.is_correct),
          timedOut: Boolean(ans?.timed_out),
          selectedText: selectedOptionObj?.text ?? null,
          correctText: correctOptionObj?.text ?? q.options[q.correct_option] ?? "",
        };
      });
    }

    return NextResponse.json({
      authenticated: true,
      serverTime: new Date(nowMs).toISOString(),
      roomCode: session.room_code,
      sessionStatus: session.status,
      joinedCount: joinedCount ?? 0,
      maxParticipants: session.max_participants,
      countdownRemainingMs,
      sessionRemainingMs,
      questionRemainingMs,
      quiz: {
        title: loaded.quiz.title,
        description: loaded.quiz.description,
        perQuestionSeconds: loaded.quiz.per_question_seconds,
        totalDurationSeconds: loaded.quiz.total_duration_seconds,
        allowWebcamProctoring: loaded.quiz.allow_webcam_proctoring,
        totalQuestions: loaded.questions.length,
      },
      participant: {
        id: syncedParticipant.id,
        displayName: syncedParticipant.display_name,
        status: syncedParticipant.status,
        currentQuestionIndex: syncedParticipant.current_question_index,
        violationCount: syncedParticipant.violation_count,
        score: syncedParticipant.score,
        correctCount: syncedParticipant.correct_count,
        webcamConsented: syncedParticipant.webcam_consented,
        finishedAt: syncedParticipant.finished_at,
      },
      currentQuestion,
      leaderboard,
      resultsBreakdown,
    });
  } catch (err) {
    console.error("[Participant State GET Error]", err);
    return NextResponse.json({ error: "Failed to load session state." }, { status: 500 });
  }
}
