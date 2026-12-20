export type SessionStatus = "waiting" | "countdown" | "active" | "paused" | "finished";

export type ParticipantStatus =
  | "waiting"
  | "active"
  | "finished"
  | "flagged"
  | "auto_submitted"
  | "kicked";

export type ViolationType =
  | "fullscreen_exit"
  | "tab_switch"
  | "window_blur"
  | "devtools_shortcut"
  | "duplicate_tab"
  | "duplicate_login_attempt"
  | "other";

export interface QuizRow {
  id: string;
  title: string;
  description: string | null;
  per_question_seconds: number;
  total_duration_seconds: number;
  allow_webcam_proctoring: boolean;
  created_at: string;
}

export interface QuestionRow {
  id: string;
  quiz_id: string;
  position: number;
  prompt: string;
  options: string[];
  correct_option: number;
  points: number;
}

export interface SessionRow {
  id: string;
  quiz_id: string;
  room_code: string;
  host_token_hash: string;
  status: SessionStatus;
  max_participants: number;
  countdown_ends_at: string | null;
  started_at: string | null;
  ends_at: string | null;
  paused_at: string | null;
  total_paused_ms: number;
  extra_seconds: number;
  finished_at: string | null;
  created_at: string;
}

export interface ParticipantRow {
  id: string;
  session_id: string;
  display_name: string;
  normalized_name: string;
  token_hash: string;
  ip_address: string;
  user_agent: string | null;
  status: ParticipantStatus;
  current_question_index: number;
  question_started_at: string | null;
  question_deadline_at: string | null;
  violation_count: number;
  score: number;
  correct_count: number;
  duplicate_flag: boolean;
  duplicate_reason: string | null;
  webcam_consented: boolean;
  joined_at: string;
  last_seen_at: string;
  finished_at: string | null;
}

export interface ViolationRow {
  id: string;
  session_id: string;
  participant_id: string;
  violation_type: ViolationType;
  details: string | null;
  strike_number: number;
  occurred_at: string;
}

export interface ClientQuestionPayload {
  id: string;
  index: number;
  totalQuestions: number;
  prompt: string;
  options: { index: number; text: string }[];
  points: number;
}

export interface LeaderboardEntry {
  rank: number;
  participantId: string;
  displayName: string;
  score: number;
  correctCount: number;
  totalQuestions: number;
  status: ParticipantStatus;
  violationCount: number;
  finishedAt: string | null;
}
