import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyReading, type ReadingKind } from "../src/classify.ts";
import { readingProfile } from "../src/packs.ts";

const profile = readingProfile("sg");
const KINDS: ReadingKind[] = ["fresh", "silent", "late", "garbage"];

test("classify: normal fresh reading", () => {
  const result = classifyReading({ id: "r1", receivedAtMs: 1000, respondedAtMs: 1900, score: 87 }, profile);
  assert.equal(result.kind, "fresh");
  assert.equal(result.latencyMs, 900);
  assert.equal(result.action, "none");
});

test("classify: empty input is garbage with an action", () => {
  for (const empty of [null, undefined, {}]) {
    const result = classifyReading(empty, profile);
    assert.equal(result.kind, "garbage");
    assert.notEqual(result.action, "none");
  }
});

test("classify: malformed readings never throw and are garbage", () => {
  const malformed = [
    "not-an-object",
    42,
    [],
    { id: "r", receivedAtMs: "soon", respondedAtMs: 1 },
    { id: "r", receivedAtMs: 1000, respondedAtMs: Number.NaN },
    { id: "r", receivedAtMs: 1000, respondedAtMs: 900, score: 50 },
    { id: "r", receivedAtMs: 1000, respondedAtMs: 1100, score: "high" },
  ];
  for (const reading of malformed) {
    const result = classifyReading(reading, profile);
    assert.equal(result.kind, "garbage", JSON.stringify(reading));
    assert.notEqual(result.action, "none");
    assert.ok(result.reason.length > 10);
  }
});

test("classify: boundary values at late and timeout budgets", () => {
  const atLate = classifyReading({ receivedAtMs: 0, respondedAtMs: 1000, score: 1 }, profile);
  assert.equal(atLate.kind, "fresh");
  const overLate = classifyReading({ receivedAtMs: 0, respondedAtMs: 1001, score: 1 }, profile);
  assert.equal(overLate.kind, "late");
  const atTimeout = classifyReading({ receivedAtMs: 0, respondedAtMs: 10000, score: 1 }, profile);
  assert.equal(atTimeout.kind, "late");
  const overTimeout = classifyReading({ receivedAtMs: 0, respondedAtMs: 10001, score: 1 }, profile);
  assert.equal(overTimeout.kind, "late");
  assert.match(overTimeout.reason, /timed out/);
});

test("classify: silent reading without response", () => {
  const result = classifyReading({ id: "r9", receivedAtMs: 1000, respondedAtMs: null }, profile);
  assert.equal(result.kind, "silent");
  assert.equal(result.latencyMs, null);
  assert.match(result.action, /retry/);
  assert.match(result.action, /10000 ms/);
});

test("classify: property - every input gets exactly one kind and non-fresh has an action", () => {
  const inputs: unknown[] = [
    null, undefined, true, 0, -1, 1.5, "x", [], {}, [1, 2],
    { receivedAtMs: 0 }, { receivedAtMs: 0, respondedAtMs: 0, score: 0 },
    { receivedAtMs: 0, respondedAtMs: 20000, score: 50 },
    { receivedAtMs: 0, respondedAtMs: -1, score: 50 },
    { receivedAtMs: 0, respondedAtMs: 5, score: 101 },
  ];
  for (const input of inputs) {
    const result = classifyReading(input, profile);
    assert.ok(KINDS.includes(result.kind), `${JSON.stringify(input)} -> ${result.kind}`);
    if (result.kind !== "fresh") assert.notEqual(result.action, "none");
    assert.equal(typeof result.reason, "string");
  }
});
