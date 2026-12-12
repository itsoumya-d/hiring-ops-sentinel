import type { ReadingProfile } from "./packs.ts";

export type ReadingKind = "fresh" | "silent" | "late" | "garbage";

export interface Classification {
  id: string;
  kind: ReadingKind;
  latencyMs: number | null;
  reason: string;
  action: string;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function readingId(reading: Record<string, unknown>): string {
  return typeof reading.id === "string" && reading.id.trim().length > 0 ? reading.id.trim() : "(missing id)";
}

/**
 * Classify one AI matching/chat reading as fresh, silent, late or garbage.
 * Never throws: any JSON value gets exactly one classification, and every
 * non-fresh one carries the action a human or service should take next.
 */
export function classifyReading(reading: unknown, profile: ReadingProfile): Classification {
  if (reading === null || typeof reading !== "object" || Array.isArray(reading)) {
    return {
      id: "(malformed)",
      kind: "garbage",
      latencyMs: null,
      reason: "reading must be a JSON object",
      action: "discard it, re-request the match, and attach the raw payload to the incident",
    };
  }
  const record = reading as Record<string, unknown>;
  const id = readingId(record);
  const receivedAtMs = record.receivedAtMs;
  if (!isFiniteNumber(receivedAtMs)) {
    return {
      id,
      kind: "garbage",
      latencyMs: null,
      reason: "receivedAtMs must be a finite epoch-millisecond number",
      action: "fix the producer's timestamp field, discard the reading, and re-request the match",
    };
  }
  const respondedAtMs = record.respondedAtMs;
  if (respondedAtMs === null || respondedAtMs === undefined) {
    return {
      id,
      kind: "silent",
      latencyMs: null,
      reason: `no response after receipt at ${receivedAtMs}`,
      action: `retry the reading, and page the AI-service owner if it stays silent for another ${profile.timeoutMs} ms`,
    };
  }
  if (!isFiniteNumber(respondedAtMs)) {
    return {
      id,
      kind: "garbage",
      latencyMs: null,
      reason: "respondedAtMs must be null (no answer yet) or a finite epoch-millisecond number",
      action: "fix the producer's timestamp field, discard the reading, and re-request the match",
    };
  }
  const latencyMs = respondedAtMs - receivedAtMs;
  if (latencyMs < 0) {
    return {
      id,
      kind: "garbage",
      latencyMs,
      reason: `response timestamp ${respondedAtMs} precedes receipt ${receivedAtMs}`,
      action: "check clock synchronisation on the producer, discard the reading, and re-request the match",
    };
  }
  if (latencyMs > profile.timeoutMs) {
    return {
      id,
      kind: "late",
      latencyMs,
      reason: `timed out: ${latencyMs} ms exceeds the ${profile.timeoutMs} ms response budget`,
      action: `alert the AI-service owner now: ${latencyMs} ms is past the ${profile.timeoutMs} ms timeout`,
    };
  }
  if (latencyMs > profile.lateMs) {
    return {
      id,
      kind: "late",
      latencyMs,
      reason: `${latencyMs} ms over the ${profile.lateMs} ms latency budget`,
      action: `keep the result but alert the AI-service owner: ${latencyMs} ms over the ${profile.lateMs} ms budget`,
    };
  }
  const score = record.score;
  if (!isFiniteNumber(score)) {
    return {
      id,
      kind: "garbage",
      latencyMs,
      reason: "score must be a finite number",
      action: "discard the score, re-request the match, and attach the raw payload to the incident",
    };
  }
  if (score < profile.minScore || score > profile.maxScore) {
    return {
      id,
      kind: "garbage",
      latencyMs,
      reason: `score ${score} is outside the usable range ${profile.minScore}-${profile.maxScore}`,
      action: "discard the score, re-request the match, and attach the raw payload to the incident",
    };
  }
  return {
    id,
    kind: "fresh",
    latencyMs,
    reason: `answered in ${latencyMs} ms with score ${score}`,
    action: "none",
  };
}
