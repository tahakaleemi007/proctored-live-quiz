import { NextRequest, NextResponse } from "next/server";
import { getSessionAndQuizByCode, verifyHostRequest } from "@/lib/auth";
import {
  buildLeaderboard,
  syncParticipantProgress,
  syncSessionClock,
} from "@/lib/quiz-engine";
import { getSupabaseAdmin } from "@/lib/supabase-server";
import { ParticipantRow, ViolationRow } from "@/lib/types";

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

    if (!verifyHostRequest(req, code, loaded.session)) {
      return NextResponse.json({ error: "Unauthorized host access." }, { status: 401 });
    }

    const supabase = getSupabaseAdmin();
    const session = await syncSessionClock(supabase, loaded.session);

    const { data: rawParticipants } = await supabase
      .from("participants")
      .select("*")
      .eq("session_id", session.id)
      .order("joined_at", { ascending: true });

    let participants = (rawParticipants || []) as ParticipantRow[];

    if (session.status === "active" || session.status === "finished") {
      participants = await Promise.all(
        participants.map((p) =>
          syncParticipantProgress({
            supabase,
            session,
            quiz: loaded.quiz,
            questions: loaded.questions,
            participant: p,
          })
        )
      );
    }

    const [{ data: violations }, { data: snapshots }] = await Promise.all([
      supabase
        .from("violations")
        .select("*")
        .eq("session_id", session.id)
        .order("occurred_at", { ascending: false }),
      supabase
        .from("webcam_snapshots")
        .select("id, participant_id, image_data, captured_at")
        .eq("session_id", session.id)
        .order("captured_at", { ascending: false })
        .limit(120),
    ]);

    const violationsByParticipant: Record<string, ViolationRow[]> = {};
    for (const v of (violations || []) as ViolationRow[]) {
      if (!violationsByParticipant[v.participant_id]) {
        violationsByParticipant[v.participant_id] = [];
      }
      violationsByParticipant[v.participant_id].push(v);
    }

    const snapshotsByParticipant: Record<
      string,
      { id: string; image_data: string; captured_at: string }[]
    > = {};
    for (const s of snapshots || []) {
      if (!snapshotsByParticipant[s.participant_id]) {
        snapshotsByParticipant[s.participant_id] = [];
      }
      snapshotsByParticipant[s.participant_id].push(s);
    }

    const safeParticipants = participants.map((p) => ({
      id: p.id,
      displayName: p.display_name,
      ipAddress: p.ip_address,
      status: p.status,
      currentQuestionIndex: p.current_question_index,
      violationCount: p.violation_count,
      score: p.score,
      correctCount: p.correct_count,
      duplicateFlag: p.duplicate_flag,
      duplicateReason: p.duplicate_reason,
      webcamConsented: p.webcam_consented,
      joinedAt: p.joined_at,
      lastSeenAt: p.last_seen_at,
      finishedAt: p.finished_at,
    }));

    return NextResponse.json({
      serverTime: new Date().toISOString(),
      session: {
        id: session.id,
        roomCode: session.room_code,
        status: session.status,
        maxParticipants: session.max_participants,
        countdownEndsAt: session.countdown_ends_at,
        startedAt: session.started_at,
        endsAt: session.ends_at,
        pausedAt: session.paused_at,
        extraSeconds: session.extra_seconds,
        finishedAt: session.finished_at,
      },
      quiz: {
        id: loaded.quiz.id,
        title: loaded.quiz.title,
        description: loaded.quiz.description,
        perQuestionSeconds: loaded.quiz.per_question_seconds,
        totalDurationSeconds: loaded.quiz.total_duration_seconds,
        allowWebcamProctoring: loaded.quiz.allow_webcam_proctoring,
        totalQuestions: loaded.questions.length,
      },
      participants: safeParticipants,
      violationsByParticipant,
      snapshotsByParticipant,
      leaderboard: buildLeaderboard(participants, loaded.questions.length),
    });
  } catch (err) {
    console.error("[Host Session GET Error]", err);
    return NextResponse.json({ error: "Failed to load host session." }, { status: 500 });
  }
}
