import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedParticipant, getSessionAndQuizByCode } from "@/lib/auth";
import {
  extractClientIp,
  generateRandomToken,
  hashToken,
  normalizeName,
  participantCookieName,
} from "@/lib/crypto";
import { syncSessionClock } from "@/lib/quiz-engine";
import { broadcastRoomEvent, getSupabaseAdmin } from "@/lib/supabase-server";

interface JoinBody {
  displayName?: string;
  webcamConsented?: boolean;
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const loaded = await getSessionAndQuizByCode(code);
    if (!loaded) {
      return NextResponse.json({ error: "Room code not found." }, { status: 404 });
    }

    const supabase = getSupabaseAdmin();
    const session = await syncSessionClock(supabase, loaded.session);
    const body = (await req.json().catch(() => ({}))) as JoinBody;
    const rawName = body.displayName?.trim() || "";

    // Check if this browser already has a valid participant cookie for this session
    const existingSelf = await getAuthenticatedParticipant(req, code, session.id);
    if (existingSelf) {
      if (existingSelf.status === "kicked") {
        return NextResponse.json(
          { error: "You have been removed from this session by the host." },
          { status: 403 }
        );
      }

      if (rawName && normalizeName(rawName) !== existingSelf.normalized_name) {
        return NextResponse.json(
          {
            error: `This browser is already locked to participant "${existingSelf.display_name}". Only one active session is allowed.`,
          },
          { status: 409 }
        );
      }

      // Resume existing attempt without resetting timers
      if (body.webcamConsented && !existingSelf.webcam_consented) {
        await supabase
          .from("participants")
          .update({ webcam_consented: true, last_seen_at: new Date().toISOString() })
          .eq("id", existingSelf.id);
      }

      return NextResponse.json({
        resumed: true,
        participantId: existingSelf.id,
        displayName: existingSelf.display_name,
        roomCode: session.room_code,
      });
    }

    if (!rawName || rawName.length > 60) {
      return NextResponse.json(
        { error: "Display name is required (1 to 60 characters)." },
        { status: 400 }
      );
    }

    const normName = normalizeName(rawName);
    const ipAddress = extractClientIp(req);
    const userAgent = req.headers.get("user-agent") || null;
    const participantToken = generateRandomToken(32);
    const tokenHash = hashToken(participantToken);

    const { data: rpcResult, error: rpcErr } = await supabase.rpc(
      "join_participant_atomic",
      {
        p_session_id: session.id,
        p_display_name: rawName,
        p_normalized_name: normName,
        p_token_hash: tokenHash,
        p_ip_address: ipAddress,
        p_user_agent: userAgent,
        p_webcam_consented: Boolean(body.webcamConsented),
      }
    );

    if (rpcErr || !rpcResult) {
      console.error("[Join RPC Error]", rpcErr);
      return NextResponse.json({ error: "Failed to join room." }, { status: 500 });
    }

    const result = rpcResult as {
      error?: string;
      participant?: { id: string; display_name: string };
      duplicate_flag?: boolean;
    };

    if (result.error === "DUPLICATE_NAME") {
      // Flag the duplicate login attempt for host visibility without harming the legitimate user's strike count
      const { data: existingTarget } = await supabase
        .from("participants")
        .select("id, duplicate_reason")
        .eq("session_id", session.id)
        .eq("normalized_name", normName)
        .single();

      if (existingTarget) {
        const note = `Rejected duplicate login attempt from IP ${ipAddress}`;
        await supabase
          .from("participants")
          .update({
            duplicate_flag: true,
            duplicate_reason: existingTarget.duplicate_reason
              ? `${existingTarget.duplicate_reason}; ${note}`
              : note,
          })
          .eq("id", existingTarget.id);
        await broadcastRoomEvent(code, "participants_update", {
          reason: "duplicate_login_attempt",
        });
      }

      return NextResponse.json(
        {
          error:
            "This display name is already active in this room. Second logins or devices are not permitted.",
        },
        { status: 409 }
      );
    }

    if (result.error === "ROOM_FULL") {
      return NextResponse.json(
        { error: `Room is full (maximum ${session.max_participants} participants reached).` },
        { status: 409 }
      );
    }

    if (result.error === "SESSION_FINISHED") {
      return NextResponse.json(
        { error: "This quiz session has already ended." },
        { status: 409 }
      );
    }

    if (!result.participant) {
      return NextResponse.json({ error: "Unable to join session." }, { status: 500 });
    }

    await broadcastRoomEvent(code, "participants_update", {
      reason: "joined",
      participantId: result.participant.id,
    });

    const res = NextResponse.json(
      {
        resumed: false,
        participantId: result.participant.id,
        displayName: result.participant.display_name,
        roomCode: session.room_code,
      },
      { status: 201 }
    );

    res.cookies.set(participantCookieName(code), participantToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24,
    });

    return res;
  } catch (err) {
    console.error("[Join Error]", err);
    return NextResponse.json({ error: "Failed to join room." }, { status: 500 });
  }
}
