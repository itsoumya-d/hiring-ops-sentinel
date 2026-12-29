# hiring-ops-sentinel

Classifies AI matching and chat readings from a hiring platform as **fresh, silent, late or garbage** - and turns every problem into one alert that says what to do next - in front of a hard-bounded ingest queue.

## Who it is for

Platform engineers at job / hiring marketplaces running AI matching, chat and recommendation services, where a stalled or malformed AI reading quietly degrades every recommendation and nobody is paged.

## The problem

An AI reading can fail in three silent ways: it never answers (silent), it answers far too slowly (late), or it answers with a useless payload - a null score, a score outside the usable range, a string where a number belongs, a response timestamp before the request (garbage). A pass-through handler treats all of them as results. This repo names each failure, keeps the bounded queue in front of it, and gives each one the next action.

## The number it moves

Percentage of fixed failure cases handled correctly, measured with one command:

```bash
node scripts/eval.ts
```

- Before (pass-through handler that trusts every reading): **4 / 12**
- After (sentinel): **12 / 12**

The 12 cases live in `eval_cases.jsonl` (fresh at both score bounds and the late boundary, silent null/missing response, late over budget and over timeout, garbage null/out-of-range/wrong-type/negative latency). Human-approved production failures are appended there as new lines, so the eval set grows by itself.

## Quick start

```bash
node --test tests/*.test.ts     # 22 tests: packs, classifier, sentinel, watch
node scripts/eval.ts           # before 4/12 -> after 12/12
node src/cli.ts sg readings.json
mvn -B -q test -f queue/pom.xml # 6 JUnit tests for the bounded queue
```

No install step: zero runtime dependencies, Node 22+ (it runs the TypeScript directly) and JDK 17 for the queue.

## Country packs

Rules are data, one file per market: `packs/<country>/rules.json`, every rule with its `source_url` and `checked_on`, pinned in `sources.lock.json`.

| Country | Pack | Rules | Sources |
|---|---|---|---|
| `sg` Singapore | `packs/sg/rules.json` | 4 | IMDA Model AI Governance Framework, PDPC Model AI Governance Framework |
| `us` United States | `packs/us/rules.json` | 3 | NIST AI Risk Management Framework |

The country is chosen explicitly (`readingProfile("sg")`); an unknown or malformed code fails with a message listing the available packs. Timeout/latency budgets and score bounds are this repo's operating policy, and each rule says so; the `source_url` records the official guidance the policy follows.

## What is inside

- `src/classify.ts` - `classifyReading(reading, profile)`: never throws, exactly one kind per JSON value, every non-fresh kind carries an action.
- `src/sentinel.ts` - `HiringOpsSentinel`: bounded queue (drop-oldest, counted), alert de-duplication per kind + candidate for a cooldown, and stats that prove `accepted == processed + dropped + queued`.
- `src/packs.ts` - pack loader and `readingProfile(country)`.
- `src/cli.ts` - one command over a JSON array of readings, printing classifications and alerts.
- `queue/` - Java 17 `SubmissionQueue`: hard capacity, drop-oldest, bounded `drain(max)`, conservation counters, JUnit property test.

## How it stays current

A GitHub Actions workflow runs daily at 06:00 UTC (and on demand): `scripts/watch.ts` fetches every official page in `sources.lock.json`, strips the markup, hashes the text, and writes one dated report per changed pack (`watch/<pack>/<date>.json` with old/new hash and changed lines) plus `watch/latest.json`. It never edits a rule: the workflow commits only the watch files and opens an issue for a human to review and update `packs/*/rules.json`. A page that is down, slow or blocked is listed as `FAILED <url>: <error>` and retried tomorrow - the run exits 0, so a dead page never turns the watch red.

## Limits

- Operating policy, not legal advice: the packs encode this repo's budgets and the guidance they follow, not a regulator's thresholds.
- Alert cooldown is in-memory per process; there is no persistent incident store yet.
- The queue is a library with conservation counters; wiring it to a real HTTP ingest endpoint is not covered yet.
- The watch stores plain-text snapshots of public pages under `watch/text/` for diffing; it does not notify anyone beyond the GitHub issue.

## Stack and why

TypeScript on Node with `node:test` and zero runtime dependencies for the evaluator, packs and CLI (the web/Node stack of the hiring platforms this serves), and Java 17 + JUnit 5 for the bounded queue, where capacity, eviction and the conservation invariant are cheapest to prove with JVM property tests alongside a JVM backend. Rules live as JSON data with a `source_url` per rule, so a new market is a new pack file, never new code.

## Paired with `entity-embed-eval`

Together, `entity-embed-eval` and `hiring-ops-sentinel` pair calibrated entity-match similarity scoring with this CLI reading guard (`fresh`, `silent`, `late`, `garbage`) so stalled, late, or malformed readings are quarantined before downstream intake (`8/12` -> `12/12` across the 12-case fixture).
Run: `python3 ../entity-embed-eval/integrations/hiring-ops-sentinel/example.py --sentinel-dir .`

## Untrusted Agent Sandbox Gate (`src/sandbox_gate.ts`)

`evaluateSandboxRun(spec, policy, runtimeProbe)` validates untrusted agent code executions before running or merging in an SDLC pipeline: binary allowlist, blocked shell/destructive patterns, egress host allowlist (rejects `*`), write-root scoping (rejects `..` and secret paths), secret env-key filtering, finite `timeoutMs`/`memoryMb` caps, and fail-closed `runtimeProbe` health checks.

```bash
node src/sandbox_gate.ts && node --test tests/sandbox_gate.test.ts
```

Measured on the 12-case fixed suite: allow-all baseline **3 / 12** -> `evaluateSandboxRun` **12 / 12** (`7 / 7` tests passing). Limits: pre-execution static policy check with an injectable probe; does not spawn OS containers, seccomp filters, or live network firewalls.

## Self-Service Golden Path Scaffolder (`src/golden_path.ts`)

`scaffoldGoldenPath(spec, existingPaths?)`, `writeGoldenPath(spec, outputDir, writer?)`, and `runGoldenPathEval()` generate deterministic service bundles (`service.yaml`, least-privilege cached/sharded `.github/workflows/ci.yml` with flaky-test retry and concurrency cancellation, non-root `Dockerfile`, and optional `deploy/argocd-application.yaml`) with collision checks and typed `GoldenPathError` remediation messages.

```bash
node src/golden_path.ts && node --test tests/golden_path.test.ts
```

Measured on the 12-case fixed suite: naive minimal scaffold **3 / 12** -> `scaffoldGoldenPath` **12 / 12** (`7 / 7` tests passing). Limits: generates local files and manifests without creating remote Git repositories, Argo CD clusters, or cloud IAM bindings.

## Native core (Go)

`go/classifyreading` is the Go version of `classifyReading` in `src/classify.ts`. It classifies one JSON AI reading payload as `fresh`, `silent`, `late`, or `garbage` against a `ReadingProfile` with explicit sentinel errors for invalid JSON, invalid bounds, and float overflow.

Why native: It runs without a Node runtime, uses only the Go standard library, and turns non-finite profile bounds or timestamp overflow into explicit errors.

Run its tests: `cd go && go test -race ./...`

Parity: the Go code and the original give the same answer on all 16 cases of `fixtures/classifyreading.json`, which `scripts/native_fixtures.mjs` writes by running the original.
