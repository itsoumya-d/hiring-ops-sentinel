import { readFileSync } from "node:fs";
import { join } from "node:path";
import { classifyReading } from "../src/classify.ts";
import { readingProfile } from "../src/packs.ts";

interface EvalCase {
  name: string;
  reading: unknown;
  expected: string;
}

const CASES_PATH = join(import.meta.dirname, "..", "eval_cases.jsonl");

const cases: EvalCase[] = readFileSync(CASES_PATH, "utf8")
  .split("\n")
  .filter((line) => line.trim().length > 0)
  .map((line) => JSON.parse(line) as EvalCase);

const profile = readingProfile("sg");

// Baseline: the pass-through handler trusts every reading as fresh.
const baseline = (_reading: unknown): string => "fresh";

let beforePassed = 0;
let afterPassed = 0;
const rows: string[] = [];
for (const evalCase of cases) {
  const expected = evalCase.expected;
  const before = baseline(evalCase.reading);
  const after = classifyReading(evalCase.reading, profile).kind;
  if (before === expected) beforePassed += 1;
  if (after === expected) afterPassed += 1;
  rows.push(
    `  ${after === expected ? "PASS" : "FAIL"} ${evalCase.name}: expected ${expected}, got ${after}` +
      (before === expected ? " (baseline also right)" : ""),
  );
}

console.log(`hiring-ops-sentinel eval (profile sg: late ${profile.lateMs} ms, timeout ${profile.timeoutMs} ms)`);
console.log(`before (always fresh): ${beforePassed}/${cases.length}`);
console.log(`after  (sentinel):      ${afterPassed}/${cases.length}`);
console.log(rows.join("\n"));
process.exitCode = afterPassed === cases.length ? 0 : 1;
