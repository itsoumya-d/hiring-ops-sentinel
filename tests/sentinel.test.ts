import assert from "node:assert/strict";
import { test } from "node:test";
import { readingProfile } from "../src/packs.ts";
import { HiringOpsSentinel } from "../src/sentinel.ts";

const profile = readingProfile("sg");

test("sentinel: normal flow classifies and alerts in order", () => {
  const sentinel = new HiringOpsSentinel({ profile, capacity: 4 });
  sentinel.submit({ id: "a", receivedAtMs: 0, respondedAtMs: 100, score: 80, candidateId: "c1" });
  sentinel.submit({ id: "b", receivedAtMs: 0, respondedAtMs: null, candidateId: "c2" });
  const result = sentinel.process(1000);
  assert.deepEqual(result.classifications.map((c) => c.kind), ["fresh", "silent"]);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].kind, "silent");
  assert.equal(sentinel.stats.queued, 0);
});

test("sentinel: empty queue processes to nothing", () => {
  const sentinel = new HiringOpsSentinel({ profile });
  const result = sentinel.process(0);
  assert.deepEqual(result, { classifications: [], alerts: [], suppressed: 0 });
});

test("sentinel: malformed options rejected", () => {
  assert.throws(() => new HiringOpsSentinel({ profile, capacity: 0 }), RangeError);
  assert.throws(() => new HiringOpsSentinel({ profile, capacity: 1.5 }), RangeError);
  assert.throws(() => new HiringOpsSentinel({ profile, cooldownMs: -1 }), RangeError);
});

test("sentinel: boundary - queue at capacity drops exactly the oldest", () => {
  const sentinel = new HiringOpsSentinel({ profile, capacity: 3 });
  for (const id of ["1", "2", "3", "4", "5"]) {
    sentinel.submit({ id, receivedAtMs: 0, respondedAtMs: 10, score: 50 });
  }
  assert.equal(sentinel.stats.queued, 3);
  assert.equal(sentinel.stats.droppedOldest, 2);
  const result = sentinel.process(0);
  assert.deepEqual(result.classifications.map((c) => c.id), ["3", "4", "5"]);
});

test("sentinel: alert cooldown suppresses repeats then re-alerts", () => {
  const sentinel = new HiringOpsSentinel({ profile, capacity: 10, cooldownMs: 1000 });
  sentinel.submit({ id: "s1", receivedAtMs: 0, respondedAtMs: null, candidateId: "c9" });
  const first = sentinel.process(10_000);
  assert.equal(first.alerts.length, 1);

  sentinel.submit({ id: "s2", receivedAtMs: 0, respondedAtMs: null, candidateId: "c9" });
  const withinCooldown = sentinel.process(10_500);
  assert.equal(withinCooldown.alerts.length, 0);
  assert.equal(withinCooldown.suppressed, 1);

  sentinel.submit({ id: "s3", receivedAtMs: 0, respondedAtMs: null, candidateId: "c9" });
  const afterCooldown = sentinel.process(11_001);
  assert.equal(afterCooldown.alerts.length, 1);
  assert.equal(afterCooldown.suppressed, 0);
});

test("sentinel: dependency failure - fetch-style garbage payload is classified, not thrown", () => {
  const sentinel = new HiringOpsSentinel({ profile });
  sentinel.submit(undefined);
  sentinel.submit(Buffer.from("binary junk"));
  const result = sentinel.process(0);
  assert.equal(result.classifications.length, 2);
  for (const classification of result.classifications) {
    assert.equal(classification.kind, "garbage");
    assert.notEqual(classification.action, "none");
  }
});

test("sentinel: property - accepted equals processed plus dropped plus queued", () => {
  const sentinel = new HiringOpsSentinel({ profile, capacity: 5, cooldownMs: 100 });
  let processed = 0;
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let step = 0; step < 200; step += 1) {
    if (random() < 0.6) {
      sentinel.submit({ id: `p${step}`, receivedAtMs: 0, respondedAtMs: random() < 0.5 ? null : 50, score: 60 });
    } else {
      processed += sentinel.process(step * 1000).classifications.length;
    }
    const stats = sentinel.stats;
    assert.ok(stats.queued <= stats.capacity);
    assert.equal(stats.accepted, processed + stats.droppedOldest + stats.queued);
  }
});
