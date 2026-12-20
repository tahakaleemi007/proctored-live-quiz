import { QuestionRow } from "./types";

/**
 * FNV-1a 32-bit hash to derive a deterministic integer seed from any string.
 */
export function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Mulberry32 deterministic PRNG in [0, 1).
 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic Fisher-Yates shuffle that never mutates the input array.
 */
export function deterministicShuffle<T>(items: readonly T[], seedString: string): T[] {
  const result = [...items];
  const rng = createSeededRng(hashSeed(seedString));
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Returns the participant's deterministic question sequence seeded by participant ID.
 */
export function getParticipantQuestionOrder(
  questions: readonly QuestionRow[],
  participantId: string
): QuestionRow[] {
  const sortedByPosition = [...questions].sort((a, b) => a.position - b.position);
  return deterministicShuffle(sortedByPosition, `q-order:${participantId}`);
}

export interface ShuffledOptionMapping {
  shuffledIndex: number;
  originalIndex: number;
  text: string;
}

/**
 * Returns options shuffled deterministically for (participantId, questionId),
 * mapping each shuffled index back to its original index for server grading.
 */
export function getShuffledOptions(
  options: readonly string[],
  participantId: string,
  questionId: string
): ShuffledOptionMapping[] {
  const indexed = options.map((text, originalIndex) => ({ originalIndex, text }));
  const shuffled = deterministicShuffle(indexed, `opt-order:${participantId}:${questionId}`);
  return shuffled.map((item, shuffledIndex) => ({
    shuffledIndex,
    originalIndex: item.originalIndex,
    text: item.text,
  }));
}
