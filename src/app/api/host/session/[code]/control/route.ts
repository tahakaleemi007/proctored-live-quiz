import { NextRequest, NextResponse } from "next/server";
import { getSessionAndQuizByCode, verifyHostRequest } from "@/lib/auth";
import { COUNTDOWN_SECONDS, syncSessionClock } from "@/lib/quiz-engine";
import { broadcastRoomEvent, getSupabaseAdmin } from "@/lib/supabase-server";
import { ParticipantRow } from "@/lib/types";

interface ControlBody {
  action: "start" | "pause" | "resume" | "extend" | "end";
  extraSeconds?: number;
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

    if (!verifyHostRequest(req, code, loaded.session)) {
      return NextResponse.json({ error: "Unauthorized host access." }, { status: 401 });
    }

    const body = (await req.json()) as ControlBody;
    const supabase = getSupabaseAdmin();
    const session = await syncSessionClock(supabase, loaded.session);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (body.action === "start") {
      if (session.status !== "waiting") {
        return NextResponse.json(
          { error: `Cannot start session from status '${session.status}'.` },
          { status: 409 }
        );
      }

      const countdownEndsMs = nowMs + COUNTDOWN_SECONDS * 1000;
      const endsMs = countdownEndsMs + loaded.quiz.total_duration_seconds * 1000;

      const { data: updated, error } = await supabase
        .from("sessions")
        .update({
          status: "countdown",
          countdown_ends_at: new Date(countdownEndsMs).toISOString(),
          started_at: new Date(countdownEndsMs).toISOString(),
          ends_at: new Date(endsMs).toISOString(),
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (error || !updated) {
        return NextResponse.json({ error: "Failed to start session." }, { status: 500 });
      }

      await broadcastRoomEvent(code, "session_update", {
        status: "countdown",
        countdownEndsAt: updated.countdown_ends_at,
        startedAt: updated.started_at,
        endsAt: updated.ends_at,
      });

      return NextResponse.json({ session: updated });
    }

    if (body.action === "pause") {
      if (session.status !== "active" && session.status !== "countdown") {
        return NextResponse.json(
          { error: "Only an active or countdown session can be paused." },
          { status: 409 }
        );
      }

      const { data: updated, error } = await supabase
        .from("sessions")
        .update({
          status: "paused",
          paused_at: nowIso,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (error || !updated) {
        return NextResponse.json({ error: "Failed to pause session." }, { status: 500 });
      }

      await broadcastRoomEvent(code, "session_update", {
        status: "paused",
        pausedAt: nowIso,
      });

      return NextResponse.json({ session: updated });
    }

    if (body.action === "resume") {
      if (session.status !== "paused" || !session.paused_at) {
        return NextResponse.json({ error: "Session is not paused." }, { status: 409 });
      }

      const pausedMs = Math.max(0, nowMs - new Date(session.paused_at).getTime());
      const newEndsAt = session.ends_at
        ? new Date(new Date(session.ends_at).getTime() + pausedMs).toISOString()
        : null;
      const newCountdownEndsAt =
        session.countdown_ends_at && new Date(session.countdown_ends_at).getTime() > new Date(session.paused_at).getTime()
          ? new Date(new Date(session.countdown_ends_at).getTime() + pausedMs).toISOString()
          : session.countdown_ends_at;
      const nextStatus =
        newCountdownEndsAt && new Date(newCountdownEndsAt).getTime() > nowMs
          ? "countdown"
          : "active";

      const { data: updated, error } = await supabase
        .from("sessions")
        .update({
          status: nextStatus,
          paused_at: null,
          ends_at: newEndsAt,
          countdown_ends_at: newCountdownEndsAt,
          total_paused_ms: Number(session.total_paused_ms || 0) + pausedMs,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (error || !updated) {
        return NextResponse.json({ error: "Failed to resume session." }, { status: 500 });
      }

      // Shift active participants' question deadlines by the paused duration
      const { data: activeParticipants } = await supabase
        .from("participants")
        .select("*")
        .eq("session_id", session.id)
        .in("status", ["active", "flagged"]);

      for (const p of (activeParticipants || []) as ParticipantRow[]) {
        if (p.question_deadline_at) {
          const shiftedDeadline = new Date(
            new Date(p.question_deadline_at).getTime() + pausedMs
          ).toISOString();
          const shiftedStart = p.question_started_at
            ? new Date(new Date(p.question_started_at).getTime() + pausedMs).toISOString()
            : null;
          await supabase
            .from("participants")
            .update({
              question_deadline_at: shiftedDeadline,
              question_started_at: shiftedStart,
            })
            .eq("id", p.id);
        }
      }

      await broadcastRoomEvent(code, "session_update", {
        status: nextStatus,
        endsAt: newEndsAt,
        countdownEndsAt: newCountdownEndsAt,
      });

      return NextResponse.json({ session: updated });
    }

    if (body.action === "extend") {
      const extraSeconds = Number(body.extraSeconds ?? 60);
      if (!Number.isInteger(extraSeconds) || extraSeconds < 10 || extraSeconds > 1800) {
        return NextResponse.json(
          { error: "Extension must be between 10 and 1800 seconds." },
          { status: 400 }
        );
      }

      if (session.status !== "active" && session.status !== "paused") {
        return NextResponse.json(
          { error: "Can only extend time during an active or paused session." },
          { status: 409 }
        );
      }

      const addMs = extraSeconds * 1000;
      const baseEndMs = session.ends_at ? new Date(session.ends_at).getTime() : nowMs;
      const newEndsAt = new Date(baseEndMs + addMs).toISOString();

      const { data: updated, error } = await supabase
        .from("sessions")
        .update({
          ends_at: newEndsAt,
          extra_seconds: Number(session.extra_seconds || 0) + extraSeconds,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (error || !updated) {
        return NextResponse.json({ error: "Failed to extend session time." }, { status: 500 });
      }

      // Also extend active participants' current question deadline (capped at new session ends_at)
      const { data: activeParticipants } = await supabase
        .from("participants")
        .select("*")
        .eq("session_id", session.id)
        .in("status", ["active", "flagged"]);

      for (const p of (activeParticipants || []) as ParticipantRow[]) {
        if (p.question_deadline_at) {
          const extendedMs = Math.min(
            new Date(newEndsAt).getTime(),
            new Date(p.question_deadline_at).getTime() + addMs
          );
          await supabase
            .from("participants")
            .update({ question_deadline_at: new Date(extendedMs).toISOString() })
            .eq("id", p.id);
        }
      }

      await broadcastRoomEvent(code, "session_update", {
        status: updated.status,
        endsAt: newEndsAt,
        extraSeconds: updated.extra_seconds,
      });

      return NextResponse.json({ session: updated });
    }

    if (body.action === "end") {
      if (session.status === "finished") {
        return NextResponse.json({ session });
      }

      const { data: updated, error } = await supabase
        .from("sessions")
        .update({
          status: "finished",
          finished_at: nowIso,
          paused_at: null,
        })
        .eq("id", session.id)
        .select("*")
        .single();

      if (error || !updated) {
        return NextResponse.json({ error: "Failed to end session." }, { status: 500 });
      }

      await supabase
        .from("participants")
        .update({ status: "finished", finished_at: nowIso })
        .eq("session_id", session.id)
        .in("status", ["waiting", "active", "flagged"]);

      await broadcastRoomEvent(code, "session_update", {
        status: "finished",
        finishedAt: nowIso,
      });

      return NextResponse.json({ session: updated });
    }

    return NextResponse.json({ error: "Unsupported control action." }, { status: 400 });
  } catch (err) {
    console.error("[Host Control Error]", err);
    return NextResponse.json({ error: "Control action failed." }, { status: 500 });
  }
}
