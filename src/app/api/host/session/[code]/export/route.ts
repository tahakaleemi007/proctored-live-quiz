import { NextRequest, NextResponse } from "next/server";
import { getSessionAndQuizByCode, verifyHostRequest } from "@/lib/auth";
import { buildCsv } from "@/lib/csv";
import { buildLeaderboard } from "@/lib/quiz-engine";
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

    const type = req.nextUrl.searchParams.get("type") || "results";
    const supabase = getSupabaseAdmin();

    const { data: rawParticipants } = await supabase
      .from("participants")
      .select("*")
      .eq("session_id", loaded.session.id)
      .order("joined_at", { ascending: true });

    const participants = (rawParticipants || []) as ParticipantRow[];

    if (type === "violations") {
      const { data: rawViolations } = await supabase
        .from("violations")
        .select("*")
        .eq("session_id", loaded.session.id)
        .order("occurred_at", { ascending: true });

      const participantById = new Map(participants.map((p) => [p.id, p]));
      const rows = ((rawViolations || []) as ViolationRow[]).map((v) => {
        const p = participantById.get(v.participant_id);
        return [
          p?.display_name || v.participant_id,
          p?.status || "unknown",
          v.strike_number,
          v.violation_type,
          v.details || "",
          v.occurred_at,
        ];
      });

      const csv = buildCsv(
        ["Participant", "Current Status", "Strike #", "Violation Type", "Details", "Timestamp (UTC)"],
        rows
      );

      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="quiz-${code}-violations.csv"`,
        },
      });
    }

    const leaderboard = buildLeaderboard(participants, loaded.questions.length);
    const participantById = new Map(participants.map((p) => [p.id, p]));

    const rows = leaderboard.map((entry) => {
      const full = participantById.get(entry.participantId);
      const accuracy =
        entry.totalQuestions > 0
          ? `${Math.round((entry.correctCount / entry.totalQuestions) * 100)}%`
          : "0%";
      return [
        entry.rank,
        entry.displayName,
        entry.status,
        entry.score,
        entry.correctCount,
        entry.totalQuestions,
        accuracy,
        entry.violationCount,
        full?.duplicate_flag ? full.duplicate_reason || "Flagged" : "No",
        full?.ip_address || "unknown",
        full?.joined_at || "",
        entry.finishedAt || "",
      ];
    });

    const csv = buildCsv(
      [
        "Rank",
        "Display Name",
        "Status",
        "Score",
        "Correct Answers",
        "Total Questions",
        "Accuracy",
        "Violations",
        "Duplicate/IP Flag",
        "IP Address",
        "Joined At (UTC)",
        "Finished At (UTC)",
      ],
      rows
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="quiz-${code}-results.csv"`,
      },
    });
  } catch (err) {
    console.error("[Host Export Error]", err);
    return NextResponse.json({ error: "Failed to export CSV." }, { status: 500 });
  }
}
