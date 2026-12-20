import { NextRequest, NextResponse } from "next/server";
import {
  generateRandomToken,
  generateRoomCode,
  hashToken,
  hostCookieName,
} from "@/lib/crypto";
import { getSupabaseAdmin } from "@/lib/supabase-server";

interface CreateQuestionInput {
  prompt: string;
  options: string[];
  correctOption: number;
  points?: number;
}

interface CreateQuizBody {
  title: string;
  description?: string;
  perQuestionSeconds: number;
  totalDurationSeconds: number;
  allowWebcamProctoring?: boolean;
  maxParticipants?: number;
  questions: CreateQuestionInput[];
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as CreateQuizBody;

    const title = body.title?.trim();
    if (!title || title.length > 200) {
      return NextResponse.json({ error: "Quiz title is required (max 200 chars)." }, { status: 400 });
    }

    const perQuestionSeconds = Number(body.perQuestionSeconds);
    if (!Number.isInteger(perQuestionSeconds) || perQuestionSeconds < 5 || perQuestionSeconds > 600) {
      return NextResponse.json(
        { error: "Per-question time limit must be between 5 and 600 seconds." },
        { status: 400 }
      );
    }

    const totalDurationSeconds = Number(body.totalDurationSeconds);
    if (!Number.isInteger(totalDurationSeconds) || totalDurationSeconds < 30 || totalDurationSeconds > 14400) {
      return NextResponse.json(
        { error: "Total duration must be between 30 and 14400 seconds." },
        { status: 400 }
      );
    }

    const maxParticipants = body.maxParticipants ? Number(body.maxParticipants) : 30;
    if (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > 30) {
      return NextResponse.json(
        { error: "Max participants must be between 1 and 30." },
        { status: 400 }
      );
    }

    if (!Array.isArray(body.questions) || body.questions.length < 1 || body.questions.length > 100) {
      return NextResponse.json(
        { error: "Provide between 1 and 100 questions." },
        { status: 400 }
      );
    }

    const sanitizedQuestions = body.questions.map((q, idx) => {
      const prompt = q.prompt?.trim();
      const options = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).filter(Boolean) : [];
      const correctOption = Number(q.correctOption);
      const points = q.points !== undefined ? Number(q.points) : 10;

      if (!prompt) {
        throw new Error(`Question ${idx + 1} is missing prompt text.`);
      }
      if (options.length < 2 || options.length > 6) {
        throw new Error(`Question ${idx + 1} must have between 2 and 6 non-empty options.`);
      }
      if (!Number.isInteger(correctOption) || correctOption < 0 || correctOption >= options.length) {
        throw new Error(`Question ${idx + 1} has an invalid correct option index.`);
      }
      if (!Number.isInteger(points) || points < 1 || points > 1000) {
        throw new Error(`Question ${idx + 1} points must be between 1 and 1000.`);
      }

      return {
        position: idx,
        prompt,
        options,
        correct_option: correctOption,
        points,
      };
    });

    const supabase = getSupabaseAdmin();

    const { data: quiz, error: quizErr } = await supabase
      .from("quizzes")
      .insert({
        title,
        description: body.description?.trim() || null,
        per_question_seconds: perQuestionSeconds,
        total_duration_seconds: totalDurationSeconds,
        allow_webcam_proctoring: Boolean(body.allowWebcamProctoring),
      })
      .select("*")
      .single();

    if (quizErr || !quiz) {
      console.error("[Create Quiz Error]", quizErr);
      return NextResponse.json({ error: "Failed to create quiz." }, { status: 500 });
    }

    const { error: qErr } = await supabase.from("questions").insert(
      sanitizedQuestions.map((q) => ({
        ...q,
        quiz_id: quiz.id,
      }))
    );

    if (qErr) {
      console.error("[Create Questions Error]", qErr);
      await supabase.from("quizzes").delete().eq("id", quiz.id);
      return NextResponse.json({ error: "Failed to save quiz questions." }, { status: 500 });
    }

    const hostToken = generateRandomToken(32);
    const hostTokenHash = hashToken(hostToken);

    let session = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const roomCode = generateRoomCode();
      const { data: createdSession, error: sessErr } = await supabase
        .from("sessions")
        .insert({
          quiz_id: quiz.id,
          room_code: roomCode,
          host_token_hash: hostTokenHash,
          status: "waiting",
          max_participants: maxParticipants,
        })
        .select("*")
        .single();

      if (!sessErr && createdSession) {
        session = createdSession;
        break;
      }
    }

    if (!session) {
      await supabase.from("quizzes").delete().eq("id", quiz.id);
      return NextResponse.json({ error: "Failed to allocate unique room code." }, { status: 500 });
    }

    const res = NextResponse.json(
      {
        roomCode: session.room_code,
        sessionId: session.id,
        quizId: quiz.id,
        hostToken,
      },
      { status: 201 }
    );

    res.cookies.set(hostCookieName(session.room_code), hostToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24,
    });

    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request payload.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
