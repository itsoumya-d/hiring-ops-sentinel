// Runs the original `classifyReading` of this repo and writes fixtures/classifyreading.json.
// The Go core in go/classifyreading must give the same answer for every case.
import { mkdirSync, writeFileSync } from "node:fs";
import * as original from "../src/classify.ts";

const classifyReading = original.classifyReading ?? original.default?.classifyReading;

const DEFAULT_PROFILE = { timeoutMs: 5000, lateMs: 1500, minScore: 0, maxScore: 1 };
const STRICT_PROFILE = { timeoutMs: 2000, lateMs: 500, minScore: 0.2, maxScore: 0.95 };

// Each case: ["short_name", [first argument, second argument, ...]].
const CASES = [
  ["fresh_fast_mid_score", [{ id: "r-101", receivedAtMs: 1000, respondedAtMs: 1250, score: 0.72 }, DEFAULT_PROFILE]],
  ["fresh_at_late_boundary", [{ id: "r-102", receivedAtMs: 2000, respondedAtMs: 3500, score: 0.5 }, DEFAULT_PROFILE]],
  ["silent_null_response", [{ id: "r-103", receivedAtMs: 3000, respondedAtMs: null, score: 0.8 }, DEFAULT_PROFILE]],
  ["silent_missing_response", [{ id: "r-104", receivedAtMs: 4000 }, DEFAULT_PROFILE]],
  ["late_over_budget", [{ id: "r-105", receivedAtMs: 1000, respondedAtMs: 3200, score: 0.6 }, DEFAULT_PROFILE]],
  ["late_over_timeout", [{ id: "r-106", receivedAtMs: 1000, respondedAtMs: 7500, score: 0.9 }, STRICT_PROFILE]],
  ["empty_missing_id_and_whitespace", [{ id: "   ", receivedAtMs: 1000, respondedAtMs: 1100, score: 0.4 }, DEFAULT_PROFILE]],
  ["zero_latency_and_min_score", [{ id: "r-zero", receivedAtMs: 5000, respondedAtMs: 5000, score: 0 }, DEFAULT_PROFILE]],
  ["limit_max_score_exact", [{ id: "r-lim", receivedAtMs: 1000, respondedAtMs: 1500, score: 0.95 }, STRICT_PROFILE]],
  ["negative_clock_skew", [{ id: "r-neg", receivedAtMs: 5000, respondedAtMs: 4500, score: 0.5 }, DEFAULT_PROFILE]],
  ["unicode_trimmed_id", [{ id: "  日本語-é-α  ", receivedAtMs: 1000, respondedAtMs: 1400, score: 0.88 }, DEFAULT_PROFILE]],
  ["duplicate_score_out_of_range", [{ id: "r-dup", receivedAtMs: 1000, respondedAtMs: 1200, score: 1.5 }, DEFAULT_PROFILE]],
  ["invalid_non_object_array", [[1, 2, 3], DEFAULT_PROFILE]],
  ["invalid_received_at_string", [{ id: "r-bad-ts", receivedAtMs: "1000", respondedAtMs: 1200, score: 0.5 }, DEFAULT_PROFILE]],
  ["invalid_responded_at_bool", [{ id: "r-bad-resp", receivedAtMs: 1000, respondedAtMs: true, score: 0.5 }, DEFAULT_PROFILE]],
  ["invalid_missing_score", [{ id: "r-no-score", receivedAtMs: 1000, respondedAtMs: 1200 }, DEFAULT_PROFILE]],
];

// Calls the original function with the arguments of one case.
function call(args) {
  return classifyReading(...args);
}

const cases = CASES.map(([name, args]) => {
  const given = JSON.parse(JSON.stringify(args));
  try {
    return { name, args: given, expected: call(args) ?? null };
  } catch (error) {
    return { name, args: given, error: error.name };
  }
});
const data = { unit: "classifyreading", source: "src/classify.ts:classifyReading", cases };
mkdirSync(new URL("../fixtures/", import.meta.url), { recursive: true });
writeFileSync(new URL("../fixtures/classifyreading.json", import.meta.url), JSON.stringify(data, null, 2) + "\n");
process.stdout.write(`${cases.length} cases written to fixtures/classifyreading.json\n`);
