import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runWatch, sourceId, stripHtml, textHash, type WatchLock } from "../scripts/watch.ts";

const FIXTURE_DIR = join(import.meta.dirname, "fixtures", "watch", "pages");
const IMDA_URL = "https://www.imda.gov.sg/resources/press-releases-factsheets-and-speeches/factsheets/2020/ai-governance-framework";

function lockWithOneSource(): WatchLock {
  return {
    checked_on: "2026-12-12",
    sources: [{ pack: "sg", url: IMDA_URL, authority: "IMDA", hash: null }],
  };
}

function fixtures(today: string) {
  const id = sourceId(IMDA_URL);
  return (url: string): string => {
    assert.equal(url, IMDA_URL);
    const file = today >= "2026-12-13" ? `${id}.changed.html` : `${id}.html`;
    return readFileSync(join(FIXTURE_DIR, file), "utf8");
  };
}

function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out[full.slice(root.length)] = readFileSync(full, "utf8");
    }
  };
  walk(root);
  return out;
}

test("watch: changed fixture writes exactly one dated report", () => {
  const root = mkdtempSync(join(tmpdir(), "sentinel-watch-"));
  const lock = lockWithOneSource();

  const baseline = runWatch(lock, fixtures("2026-12-12"), "2026-12-12", root);
  assert.equal(baseline.baselined, 1);
  assert.equal(baseline.changed, 0);
  assert.ok(lock.sources[0].hash);

  const changed = runWatch(lock, fixtures("2026-12-13"), "2026-12-13", root);
  assert.equal(changed.changed, 1);
  assert.deepEqual(changed.changedPacks, ["sg"]);

  const reports = readdirSync(join(root, "watch", "sg"));
  assert.deepEqual(reports, ["2026-12-13.json"]);
  const report = JSON.parse(readFileSync(join(root, "watch", "sg", "2026-12-13.json"), "utf8"));
  assert.equal(report.changes.length, 1);
  assert.notEqual(report.changes[0].old_hash, report.changes[0].new_hash);
  assert.ok(report.changes[0].changed_lines.some((line: string) => line.includes("review incidents weekly")));
});

test("watch: unchanged page writes nothing", () => {
  const root = mkdtempSync(join(tmpdir(), "sentinel-watch-"));
  const lock = lockWithOneSource();
  runWatch(lock, fixtures("2026-12-12"), "2026-12-12", root);
  const before = tree(root);
  const again = runWatch(lock, fixtures("2026-12-12"), "2026-12-13", root);
  assert.equal(again.changed, 0);
  assert.equal(again.baselined, 0);
  assert.deepEqual(tree(root), before);
});

test("watch: a dead page is reported and the run still completes", () => {
  const root = mkdtempSync(join(tmpdir(), "sentinel-watch-"));
  const lock = lockWithOneSource();
  const summary = runWatch(lock, () => {
    throw new Error("HTTP 503");
  }, "2026-12-12", root);
  assert.deepEqual(summary.failed, [{ url: IMDA_URL, error: "HTTP 503" }]);
  assert.equal(summary.checked, 1);
  assert.equal(summary.changed, 0);
});

test("watch: markup-only changes hash the same", () => {
  const a = stripHtml("<p>Keep   humans in  the loop</p><!-- x --><script>1</script>");
  const b = stripHtml("<div>Keep humans in the loop</div>");
  assert.deepEqual(a, b);
  assert.equal(textHash(a), textHash(b));
  assert.notEqual(textHash(a), textHash(["Keep humans in the loop", "and review"]));
});
