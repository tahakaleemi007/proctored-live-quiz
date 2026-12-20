import { describe, expect, it } from "vitest";
import { buildCsv, escapeCsvCell } from "../csv";
import {
  buildClientQuestion,
  buildLeaderboard,
  computeDeadlineIso,
  gradeShuffledAnswer,
} from "../quiz-engine";
import { getParticipantQuestionOrder, getShuffledOptions } from "../shuffle";
import { ParticipantRow, QuestionRow } from "../types";

const SAMPLE_QUESTIONS: QuestionRow[] = [
  {
    id: "q-1",
    quiz_id: "quiz-1",
    position: 0,
    prompt: "Question 1",
    options: ["Alpha", "Beta", "Gamma", "Delta"],
    correct_option: 2,
    points: 10,
  },
  {
    id: "q-2",
    quiz_id: "quiz-1",
    position: 1,
    prompt: "Question 2",
    options: ["One", "Two", "Three", "Four"],
    correct_option: 0,
    points: 20,
  },
  {
    id: "q-3",
    quiz_id: "quiz-1",
    position: 2,
    prompt: "Question 3",
    options: ["Red", "Green", "Blue", "Yellow"],
    correct_option: 3,
    points: 15,
  },
];

describe("Deterministic seeded shuffling", () => {
  it("produces identical question order for the same participant ID across refreshes", () => {
    const order1 = getParticipantQuestionOrder(SAMPLE_QUESTIONS, "user-abc-123");
    const order2 = getParticipantQuestionOrder(SAMPLE_QUESTIONS, "user-abc-123");
    expect(order1.map((q) => q.id)).toEqual(order2.map((q) => q.id));
  });

  it("produces identical option shuffling for the same participant & question", () => {
    const opt1 = getShuffledOptions(SAMPLE_QUESTIONS[0].options, "user-abc-123", "q-1");
    const opt2 = getShuffledOptions(SAMPLE_QUESTIONS[0].options, "user-abc-123", "q-1");
    expect(opt1).toEqual(opt2);
    expect(opt1.map((o) => o.text).sort()).toEqual(["Alpha", "Beta", "Delta", "Gamma"]);
  });

  it("produces different question or option permutations across distinct participants", () => {
    const seenOrders = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const order = getParticipantQuestionOrder(SAMPLE_QUESTIONS, `participant-${i}`);
      seenOrders.add(order.map((q) => q.id).join(","));
    }
    expect(seenOrders.size).toBeGreaterThan(1);
  });
});

describe("Server-side grading & client payload sanitization", () => {
  it("never exposes correct_option in buildClientQuestion", () => {
    const payload = buildClientQuestion(SAMPLE_QUESTIONS, 0, "user-1");
    expect(payload).not.toBeNull();
    expect("correct_option" in (payload as unknown as Record<string, unknown>)).toBe(false);
    expect(payload?.options).toHaveLength(4);
  });

  it("rejects out-of-range shuffled option indexes", () => {
    expect(() =>
      gradeShuffledAnswer({
        question: SAMPLE_QUESTIONS[0],
        participantId: "user-99",
        selectedShuffledIndex: 99,
      })
    ).toThrow("INVALID_OPTION_INDEX");
  });

  it("grades shuffled option selections accurately against original correct_option", () => {
    const q = SAMPLE_QUESTIONS[0];
    const shuffled = getShuffledOptions(q.options, "user-99", q.id);
    const correctShuffledIdx = shuffled.find((o) => o.originalIndex === q.correct_option)!.shuffledIndex;
    const wrongShuffledIdx = shuffled.find((o) => o.originalIndex !== q.correct_option)!.shuffledIndex;

    const right = gradeShuffledAnswer({
      question: q,
      participantId: "user-99",
      selectedShuffledIndex: correctShuffledIdx,
    });
    expect(right.isCorrect).toBe(true);
    expect(right.pointsAwarded).toBe(10);

    const wrong = gradeShuffledAnswer({
      question: q,
      participantId: "user-99",
      selectedShuffledIndex: wrongShuffledIdx,
    });
    expect(wrong.isCorrect).toBe(false);
    expect(wrong.pointsAwarded).toBe(0);
  });
});

describe("Deadline clamping & leaderboard ranking", () => {
  it("clamps per-question deadline to session ends_at", () => {
    const startMs = Date.parse("2026-01-01T10:00:00.000Z");
    const sessionEnd = "2026-01-01T10:00:12.000Z";
    expect(computeDeadlineIso(startMs, 30, sessionEnd)).toBe(sessionEnd);
    expect(computeDeadlineIso(startMs, 10, sessionEnd)).toBe("2026-01-01T10:00:10.000Z");
  });

  it("excludes kicked participants and sorts by score, correct count, violations, finish time", () => {
    const base: Omit<ParticipantRow, "id" | "display_name" | "score" | "status" | "violation_count"> = {
      session_id: "s1",
      normalized_name: "n",
      token_hash: "t",
      ip_address: "1.1.1.1",
      user_agent: null,
      current_question_index: 3,
      question_started_at: null,
      question_deadline_at: null,
      correct_count: 2,
      duplicate_flag: false,
      duplicate_reason: null,
      webcam_consented: false,
      joined_at: "2026-01-01T10:00:00.000Z",
      last_seen_at: "2026-01-01T10:01:00.000Z",
      finished_at: "2026-01-01T10:02:00.000Z",
    };

    const board = buildLeaderboard(
      [
        { ...base, id: "p1", display_name: "Alice", score: 20, status: "finished", violation_count: 1 },
        { ...base, id: "p2", display_name: "Bob", score: 20, status: "finished", violation_count: 0 },
        { ...base, id: "p3", display_name: "Eve", score: 50, status: "kicked", violation_count: 3 },
      ],
      3
    );

    expect(board.map((b) => b.displayName)).toEqual(["Bob", "Alice"]);
    expect(board[0].rank).toBe(1);
  });
});

describe("CSV export sanitization", () => {
  it("neutralizes spreadsheet formula prefixes and quotes commas", () => {
    expect(escapeCsvCell("=CMD('calc')")).toBe("'=CMD('calc')");
    expect(escapeCsvCell("Alice, Bob")).toBe('"Alice, Bob"');
    const csv = buildCsv(["Name", "Score"], [["+Malicious", 10]]);
    expect(csv).toBe("Name,Score\r\n'+Malicious,10");
  });
});
