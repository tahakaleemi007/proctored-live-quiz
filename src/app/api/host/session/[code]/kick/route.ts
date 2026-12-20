import { NextRequest, NextResponse } from "next/server";
import { getSessionAndQuizByCode, verifyHostRequest } from "@/lib/auth";
import { broadcastRoomEvent, getSupabaseAdmin } from "@/lib/supabase-server";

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

    if (!verifyHostRequest(req, code, loaded.session)) {
      return NextResponse.json({ error: "Unauthorized host access." }, { status: 401 });
    }

    const body = (await req.json()) as { participantId?: string };
    if (!body.participantId) {
      return NextResponse.json({ error: "participantId is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const nowIso = new Date().toISOString();

    const { data: updated, error } = await supabase
      .from("participants")
      .update({ status: "kicked", finished_at: nowIso })
      .eq("id", body.participantId)
      .eq("session_id", loaded.session.id)
      .select("id, display_name, status")
      .single();

    if (error || !updated) {
      return NextResponse.json({ error: "Participant not found." }, { status: 404 });
    }

    await broadcastRoomEvent(code, "participant_kicked", {
      participantId: updated.id,
    });
    await broadcastRoomEvent(code, "participants_update", {
      reason: "kicked",
    });

    return NextResponse.json({ participant: updated });
  } catch (err) {
    console.error("[Host Kick Error]", err);
    return NextResponse.json({ error: "Failed to kick participant." }, { status: 500 });
  }
}
