import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedParticipant, getSessionAndQuizByCode } from "@/lib/auth";
import {
  computeDeadlineIso,
  gradeShuffledAnswer,
  SUBMISSION_GRACE_MS,
  syncParticipantProgress,
  syncSessionClock,
} from "@/lib/quiz-engine";
import { getParticipantQuestionOrder } from "@/lib/shuffle";
import { broadcastRoomEvent, getSupabaseAdmin } from "@/lib/supabase-server";

interface AnswerBody {
  questionId: string;
  selectedOptionIndex: number | null;
}

export async function POST(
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
    const participant = await getAuthenticatedParticipant(req, code, session.id);

    if (!participant) {
      return NextResponse.json({ error: "Unauthorized participant session." }, { status: 401 });
    }

    const synced = await syncParticipantProgress({
      supabase,
      session,
      quiz: loaded.quiz,
      questions: loaded.questions,
      participant,
    });

    if (session.status !== "active") {
      return NextResponse.json(
        { error: `Quiz is currently '${session.status}'. Submissions are closed.` },
        { status: 409 }
      );
    }

    if (synced.status !== "active" && synced.status !== "flagged") {
      return NextResponse.json(
        { error: `Attempt is locked with status '${synced.status}'.` },
        { status: 409 }
      );
    }

    const body = (await req.json()) as AnswerBody;
    const orderedQuestions = getParticipantQuestionOrder(loaded.questions, synced.id);
    const currentQ = orderedQuestions[synced.current_question_index];

    if (!currentQ) {
      return NextResponse.json({ error: "All questions have already been completed." }, { status: 409 });
    }

    if (body.questionId !== currentQ.id) {
      return NextResponse.json(
        { error: "Question mismatch or already submitted. Going back is disabled." },
        { status: 409 }
      );
    }

    const nowMs = Date.now();
    const qDeadlineMs = synced.question_deadline_at
      ? new Date(synced.question_deadline_at).getTime()
      : nowMs;
    const sessionEndMs = session.ends_at
      ? new Date(session.ends_at).getTime()
      : Number.MAX_SAFE_INTEGER;

    if (nowMs > qDeadlineMs + SUBMISSION_GRACE_MS || nowMs > sessionEndMs + SUBMISSION_GRACE_MS) {
      return NextResponse.json(
        { error: "Server timer expired for this question." },
        { status: 409 }
      );
    }

    let selectedOriginalIndex: number | null = null;
    let selectedShuffledIndex: number | null = null;
    let isCorrect = false;
    let pointsAwarded = 0;
    const timedOut = body.selectedOptionIndex === null || body.selectedOptionIndex === undefined;

    if (!timedOut) {
      const idx = Number(body.selectedOptionIndex);
      if (!Number.isInteger(idx)) {
        return NextResponse.json({ error: "Invalid option selection." }, { status: 400 });
      }
      const graded = gradeShuffledAnswer({
        question: currentQ,
        participantId: synced.id,
        selectedShuffledIndex: idx,
      });
      selectedShuffledIndex = idx;
      selectedOriginalIndex = graded.selectedOriginalIndex;
      isCorrect = graded.isCorrect;
      pointsAwarded = graded.pointsAwarded;
    }

    const { error: insertErr } = await supabase.from("answers").insert({
      session_id: session.id,
      participant_id: synced.id,
      question_id: currentQ.id,
      question_order_index: synced.current_question_index,
      selected_shuffled_index: selectedShuffledIndex,
      selected_original_index: selectedOriginalIndex,
      is_correct: isCorrect,
      points_awarded: pointsAwarded,
      timed_out: timedOut,
      answered_at: new Date(nowMs).toISOString(),
    });

    if (insertErr) {
      // Unique constraint (participant_id, question_id) prevents replay / double-grading
      return NextResponse.json({ error: "Answer already recorded for this question." }, { status: 409 });
    }

    const nextIndex = synced.current_question_index + 1;
    const isLast = nextIndex >= orderedQuestions.length || nowMs >= sessionEndMs;
    const nextScore = synced.score + pointsAwarded;
    const nextCorrectCount = synced.correct_count + (isCorrect ? 1 : 0);

    const updatePayload = isLast
      ? {
          score: nextScore,
          correct_count: nextCorrectCount,
          current_question_index: nextIndex,
          status: "finished",
          finished_at: new Date(nowMs).toISOString(),
          last_seen_at: new Date(nowMs).toISOString(),
        }
      : {
          score: nextScore,
          correct_count: nextCorrectCount,
          current_question_index: nextIndex,
          question_started_at: new Date(nowMs).toISOString(),
          question_deadline_at: computeDeadlineIso(
            nowMs,
            loaded.quiz.per_question_seconds,
            session.ends_at
          ),
          last_seen_at: new Date(nowMs).toISOString(),
        };

    await supabase.from("participants").update(updatePayload).eq("id", synced.id);

    await broadcastRoomEvent(code, "participants_update", {
      reason: isLast ? "finished" : "answered",
      participantId: synced.id,
    });

    return NextResponse.json({
      recorded: true,
      finished: isLast,
      nextQuestionIndex: nextIndex,
    });
  } catch (err) {
    console.error("[Submit Answer Error]", err);
    return NextResponse.json({ error: "Failed to record answer." }, { status: 500 });
  }
}
