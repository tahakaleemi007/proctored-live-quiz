import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedParticipant, getSessionAndQuizByCode } from "@/lib/auth";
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

    if (!loaded.quiz.allow_webcam_proctoring) {
      return NextResponse.json(
        { error: "Webcam proctoring is disabled for this quiz." },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdmin();
    const participant = await getAuthenticatedParticipant(req, code, loaded.session.id);

    if (!participant) {
      return NextResponse.json({ error: "Unauthorized participant session." }, { status: 401 });
    }

    if (!participant.webcam_consented) {
      return NextResponse.json(
        { error: "Explicit webcam consent has not been granted." },
        { status: 403 }
      );
    }

    const body = (await req.json()) as { imageData?: string };
    const imageData = body.imageData;
    if (
      typeof imageData !== "string" ||
      (!imageData.startsWith("data:image/jpeg;base64,") &&
        !imageData.startsWith("data:image/webp;base64,")) ||
      imageData.length > 250_000
    ) {
      return NextResponse.json({ error: "Invalid snapshot image payload." }, { status: 400 });
    }

    const { error } = await supabase.from("webcam_snapshots").insert({
      session_id: loaded.session.id,
      participant_id: participant.id,
      image_data: imageData,
    });

    if (error) {
      console.error("[Snapshot Insert Error]", error);
      return NextResponse.json({ error: "Failed to store snapshot." }, { status: 500 });
    }

    await broadcastRoomEvent(code, "snapshot_captured", {
      participantId: participant.id,
    });

    return NextResponse.json({ saved: true });
  } catch (err) {
    console.error("[Snapshot Error]", err);
    return NextResponse.json({ error: "Failed to upload snapshot." }, { status: 500 });
  }
}
