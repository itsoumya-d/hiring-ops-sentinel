import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { listCountries, loadPack, PackError, PACKS_DIR, readingProfile } from "../src/packs.ts";

const ROOT = join(import.meta.dirname, "..");

test("packs: normal case loads sg and us with sourced rules", () => {
  assert.deepEqual(listCountries(), ["sg", "us"]);
  const sg = loadPack("sg");
  assert.equal(sg.country, "sg");
  assert.ok(sg.rules.length >= 3);
  for (const rule of sg.rules) {
    assert.match(rule.source_url, /^https:\/\//);
    assert.match(rule.checked_on, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(rule.decides.length > 20);
  }
  assert.deepEqual(readingProfile("sg"), { timeoutMs: 10000, lateMs: 1000, minScore: 0, maxScore: 100 });
  assert.deepEqual(readingProfile("us"), { timeoutMs: 15000, lateMs: 1500, minScore: 0, maxScore: 100 });
});

test("packs: empty and malformed country codes rejected with a next step", () => {
  assert.throws(() => loadPack(""), (error: unknown) => error instanceof PackError && error.code === "EMPTY_COUNTRY");
  assert.throws(() => loadPack("singapore"), (error: unknown) => error instanceof PackError && error.code === "MALFORMED_COUNTRY");
});

test("packs: unknown country lists what is available", () => {
  assert.throws(
    () => loadPack("xx"),
    (error: unknown) =>
      error instanceof PackError &&
      error.code === "UNKNOWN_COUNTRY" &&
      error.message.includes("sg, us") &&
      error.message.includes("Next:"),
  );
});

test("packs: missing pack directory is a dependency failure, not a crash", () => {
  assert.throws(
    () => loadPack("sg", "/nonexistent-packs-dir"),
    (error: unknown) => error instanceof PackError && error.code === "UNKNOWN_COUNTRY",
  );
});

test("packs: every rule source_url is pinned in sources.lock.json", () => {
  const lock = JSON.parse(readFileSync(join(ROOT, "sources.lock.json"), "utf8")) as {
    sources: { pack: string; url: string; checked_on: string }[];
  };
  const locked = new Set(lock.sources.map((source) => source.url));
  for (const country of listCountries()) {
    for (const rule of loadPack(country, PACKS_DIR).rules) {
      assert.ok(locked.has(rule.source_url), `${rule.id} source ${rule.source_url} is not in sources.lock.json`);
    }
  }
  for (const source of lock.sources) {
    assert.match(source.checked_on, /^\d{4}-\d{2}-\d{2}$/);
  }
});
