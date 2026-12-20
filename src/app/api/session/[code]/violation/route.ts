import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedParticipant, getSessionAndQuizByCode } from "@/lib/auth";
import { syncSessionClock } from "@/lib/quiz-engine";
import { broadcastRoomEvent, getSupabaseAdmin } from "@/lib/supabase-server";
import { ViolationType } from "@/lib/types";

const ALLOWED_TYPES: ReadonlySet<ViolationType> = new Set([
  "fullscreen_exit",
  "tab_switch",
  "window_blur",
  "devtools_shortcut",
  "duplicate_tab",
  "other",
]);

interface ViolationBody {
  type: ViolationType;
  details?: string;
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

    // Violations only count while the quiz is actively running
    if (session.status !== "active") {
      return NextResponse.json({
        ignored: true,
        violationCount: participant.violation_count,
        status: participant.status,
      });
    }

    const body = (await req.json()) as ViolationBody;
    const vType: ViolationType = ALLOWED_TYPES.has(body.type) ? body.type : "other";
    const details = body.details?.slice(0, 300) || null;

    const { data: rpcResult, error: rpcErr } = await supabase.rpc(
      "record_violation_atomic",
      {
        p_participant_id: participant.id,
        p_violation_type: vType,
        p_details: details,
      }
    );

    if (rpcErr || !rpcResult) {
      console.error("[Violation RPC Error]", rpcErr);
      return NextResponse.json({ error: "Failed to log violation." }, { status: 500 });
    }

    const result = rpcResult as {
      already_locked?: boolean;
      violation_count: number;
      status: string;
      action?: "warn" | "locked";
      score: number;
    };

    if (!result.already_locked) {
      await broadcastRoomEvent(code, "violation_logged", {
        participantId: participant.id,
        displayName: participant.display_name,
        violationType: vType,
        violationCount: result.violation_count,
        status: result.status,
      });
      await broadcastRoomEvent(code, "participants_update", {
        reason: "violation",
        participantId: participant.id,
      });
    }

    return NextResponse.json({
      action: result.already_locked ? "locked" : result.action,
      violationCount: result.violation_count,
      status: result.status,
      score: result.score,
    });
  } catch (err) {
    console.error("[Violation Route Error]", err);
    return NextResponse.json({ error: "Failed to process violation." }, { status: 500 });
  }
}
