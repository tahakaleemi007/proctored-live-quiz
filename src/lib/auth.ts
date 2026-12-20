import { NextRequest } from "next/server";
import { hashToken, hostCookieName, participantCookieName } from "./crypto";
import { getSupabaseAdmin } from "./supabase-server";
import { ParticipantRow, QuestionRow, QuizRow, SessionRow } from "./types";

export async function getSessionAndQuizByCode(roomCode: string): Promise<{
  session: SessionRow;
  quiz: QuizRow;
  questions: QuestionRow[];
} | null> {
  if (!/^\d{6}$/.test(roomCode)) return null;
  const supabase = getSupabaseAdmin();

  const { data: session, error: sessionErr } = await supabase
    .from("sessions")
    .select("*")
    .eq("room_code", roomCode)
    .single();

  if (sessionErr || !session) return null;

  const [{ data: quiz }, { data: questions }] = await Promise.all([
    supabase.from("quizzes").select("*").eq("id", session.quiz_id).single(),
    supabase
      .from("questions")
      .select("*")
      .eq("quiz_id", session.quiz_id)
      .order("position", { ascending: true }),
  ]);

  if (!quiz || !questions) return null;

  return {
    session: session as SessionRow,
    quiz: quiz as QuizRow,
    questions: questions as QuestionRow[],
  };
}

export function verifyHostRequest(
  req: NextRequest,
  roomCode: string,
  session: SessionRow
): boolean {
  const tokenFromHeader = req.headers.get("x-host-token");
  const tokenFromCookie = req.cookies.get(hostCookieName(roomCode))?.value;
  const token = tokenFromHeader || tokenFromCookie;
  if (!token) return false;
  return hashToken(token) === session.host_token_hash;
}

export async function getAuthenticatedParticipant(
  req: NextRequest,
  roomCode: string,
  sessionId: string
): Promise<ParticipantRow | null> {
  const token =
    req.headers.get("x-participant-token") ||
    req.cookies.get(participantCookieName(roomCode))?.value;
  if (!token) return null;

  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("participants")
    .select("*")
    .eq("session_id", sessionId)
    .eq("token_hash", hashToken(token))
    .single();

  return (data as ParticipantRow) || null;
}
