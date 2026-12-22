import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export type RuntimeKind = "node" | "python" | "go";
export type ServiceTier = "tier-1" | "tier-2" | "tier-3";
export type DeployTarget = "github-actions" | "argocd";
export type GoldenPathErrorCode = "EMPTY_INPUT" | "MALFORMED_INPUT" | "BOUNDARY_EXCEEDED" | "COLLISION" | "TEMPLATE_IO_FAILED";

export interface GoldenPathSpec {
  name: string; runtime: RuntimeKind; owner: string; tier: ServiceTier;
  enableCache: boolean; parallelShards: number; flakyRetries: number;
  deployTarget: DeployTarget; namespace?: string;
}

export interface GoldenPathOutput {
  serviceName: string; runtime: RuntimeKind; deployTarget: DeployTarget;
  files: Record<string, string>; checks: string[];
}

export interface GoldenPathEvalReport {
  total: number; baselinePassed: number; passed: number; failed: number; durationMs: number;
  cases: { id: string; passed: boolean; baseline: boolean }[];
}

export type FileWriter = (absPath: string, content: string) => void;

export class GoldenPathError extends Error {
  readonly code: GoldenPathErrorCode;
  constructor(code: GoldenPathErrorCode, message: string) {
    super(message); this.name = "GoldenPathError"; this.code = code;
  }
}

const SLUG_RE = /^[a-z][a-z0-9-]{1,48}[a-z0-9]$/;
const OWNER_RE = /^[a-z0-9][a-z0-9-_/]{0,62}$/;
const RUNTIMES = new Set<string>(["node", "python", "go"]);
const TIERS = new Set<string>(["tier-1", "tier-2", "tier-3"]);
const TARGETS = new Set<string>(["github-actions", "argocd"]);

const RUNTIME_META: Record<RuntimeKind, { image: string; setup: string; cache: string; test: string }> = {
  node: { image: "node:22-alpine", setup: 'actions/setup-node@v4\n        with:\n          node-version: "22"', cache: '          cache: "npm"', test: "npm test" },
  python: { image: "python:3.12-slim", setup: 'actions/setup-python@v5\n        with:\n          python-version: "3.12"', cache: '          cache: "pip"', test: "pytest -q" },
  go: { image: "golang:1.23-alpine", setup: 'actions/setup-go@v5\n        with:\n          go-version: "1.23"', cache: "          cache: true", test: "go test ./..." },
};

function validateSpec(spec: GoldenPathSpec): GoldenPathSpec {
  if (!spec || typeof spec !== "object") throw new GoldenPathError("MALFORMED_INPUT", "Spec must be an object. Next: pass a GoldenPathSpec.");
  const name = typeof spec.name === "string" ? spec.name.trim() : "";
  const owner = typeof spec.owner === "string" ? spec.owner.trim() : "";
  if (!name) throw new GoldenPathError("EMPTY_INPUT", "Service name is required. Next: pass e.g. 'billing-events'.");
  if (!owner) throw new GoldenPathError("EMPTY_INPUT", "Service owner is required. Next: pass e.g. 'platform-team'.");
  if (!SLUG_RE.test(name)) throw new GoldenPathError("MALFORMED_INPUT", `Service name '${name}' must be a lowercase DNS slug (3-50 chars). Next: use e.g. 'billing-events'.`);
  if (!OWNER_RE.test(owner)) throw new GoldenPathError("MALFORMED_INPUT", `Owner '${owner}' must match team slug syntax. Next: use e.g. 'platform-team'.`);
  if (!RUNTIMES.has(spec.runtime)) throw new GoldenPathError("MALFORMED_INPUT", `Unsupported runtime '${String(spec.runtime)}'. Next: choose node, python, or go.`);
  if (!TIERS.has(spec.tier)) throw new GoldenPathError("MALFORMED_INPUT", `Unsupported tier '${String(spec.tier)}'. Next: choose tier-1, tier-2, or tier-3.`);
  if (!TARGETS.has(spec.deployTarget)) throw new GoldenPathError("MALFORMED_INPUT", `Unsupported deployTarget '${String(spec.deployTarget)}'. Next: choose github-actions or argocd.`);
  if (!Number.isInteger(spec.parallelShards) || spec.parallelShards < 1 || spec.parallelShards > 16) {
    throw new GoldenPathError("BOUNDARY_EXCEEDED", `parallelShards must be an integer in 1..16 (got ${spec.parallelShards}). Next: pass e.g. 4.`);
  }
  if (!Number.isInteger(spec.flakyRetries) || spec.flakyRetries < 0 || spec.flakyRetries > 3) {
    throw new GoldenPathError("BOUNDARY_EXCEEDED", `flakyRetries must be an integer in 0..3 (got ${spec.flakyRetries}). Next: pass e.g. 1.`);
  }
  return { ...spec, name, owner, namespace: spec.namespace?.trim() || name };
}

function buildWorkflow(spec: GoldenPathSpec): string {
  const meta = RUNTIME_META[spec.runtime];
  const setupBlock = spec.enableCache ? `${meta.setup}\n${meta.cache}` : meta.setup;
  const shards = Array.from({ length: spec.parallelShards }, (_, i) => i + 1).join(", ");
  const strategy = spec.parallelShards > 1 ? `    strategy:\n      fail-fast: false\n      matrix:\n        shard: [${shards}]` : "";
  const testRun = spec.flakyRetries > 0
    ? `      - name: Run tests with flaky retry\n        env:\n          max-attempts: ${spec.flakyRetries + 1}\n        run: |\n          for i in $(seq 1 ${spec.flakyRetries + 1}); do ${meta.test} && exit 0; echo "retry $i"; done; exit 1`
    : `      - name: Run tests\n        run: ${meta.test}`;
  return [
    `name: CI (${spec.name})`, "on:", "  pull_request:", "  push:", "    branches: [main]",
    "permissions:", "  contents: read", "concurrency:", "  group: ci-${{ github.ref }}",
    "  cancel-in-progress: true", "jobs:", "  test:", "    runs-on: ubuntu-latest",
    "    timeout-minutes: 15", strategy, "    steps:", "      - uses: actions/checkout@v4",
    `      - uses: ${setupBlock}`, testRun,
  ].filter(Boolean).join("\n") + "\n";
}

export function scaffoldGoldenPath(spec: GoldenPathSpec, existingPaths: string[] = []): GoldenPathOutput {
  const clean = validateSpec(spec);
  const meta = RUNTIME_META[clean.runtime];
  const files: Record<string, string> = {
    "service.yaml": `name: ${clean.name}\nowner: ${clean.owner}\nruntime: ${clean.runtime}\ntier: ${clean.tier}\ndeploy_target: ${clean.deployTarget}\n`,
    ".github/workflows/ci.yml": buildWorkflow(clean),
    Dockerfile: [
      `FROM ${meta.image}`, "WORKDIR /app", "COPY . .",
      "RUN addgroup -S nonroot 2>/dev/null || groupadd -r nonroot && adduser -S -G nonroot nonroot 2>/dev/null || useradd -r -g nonroot nonroot",
      "USER nonroot", 'CMD ["sh", "-c", "echo service ready"]',
    ].join("\n") + "\n",
  };
  if (clean.deployTarget === "argocd") {
    files["deploy/argocd-application.yaml"] = [
      "apiVersion: argoproj.io/v1alpha1", "kind: Application", "metadata:", `  name: ${clean.name}`,
      "spec:", "  destination:", `    namespace: ${clean.namespace}`,
      "  syncPolicy:", "    automated:", "      prune: true", "      selfHeal: true",
    ].join("\n") + "\n";
  }
  const existing = new Set(existingPaths.map((p) => p.replace(/^\.?\//, "")));
  for (const rel of Object.keys(files)) {
    if (existing.has(rel)) throw new GoldenPathError("COLLISION", `Target file '${rel}' already exists. Next: choose a new directory or service name.`);
  }
  const checks = ["least-privilege-ci", "concurrency-cancel", "timeout-cap", "non-root-docker", "no-collision"];
  if (clean.enableCache) checks.push("dependency-cache");
  if (clean.parallelShards > 1) checks.push("parallel-shards");
  if (clean.flakyRetries > 0) checks.push("flaky-retry");
  if (clean.deployTarget === "argocd") checks.push("argocd-gitops");
  return { serviceName: clean.name, runtime: clean.runtime, deployTarget: clean.deployTarget, files, checks };
}

export function writeGoldenPath(spec: GoldenPathSpec, outputDir: string, writer?: FileWriter): GoldenPathOutput {
  const out = scaffoldGoldenPath(spec);
  const root = resolve(outputDir);
  const write: FileWriter = writer ?? ((abs, content) => { mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, content, "utf8"); });
  for (const [rel, content] of Object.entries(out.files)) {
    try { write(join(root, rel), content); }
    catch (err) {
      throw new GoldenPathError("TEMPLATE_IO_FAILED", `Failed writing '${rel}': ${err instanceof Error ? err.message : String(err)}. Next: verify outputDir is writable.`);
    }
  }
  return out;
}

export function runGoldenPathEval(): GoldenPathEvalReport {
  const start = performance.now();
  const base: GoldenPathSpec = {
    name: "sample-svc", runtime: "node", owner: "core-eng", tier: "tier-1",
    enableCache: true, parallelShards: 4, flakyRetries: 1, deployTarget: "argocd",
  };
  const throwsCode = (fn: () => unknown, code: GoldenPathErrorCode): boolean => {
    try { fn(); return false; } catch (e) { return e instanceof GoldenPathError && e.code === code; }
  };
  const ok = scaffoldGoldenPath(base);
  const ci = ok.files[".github/workflows/ci.yml"];
  const cases = [
    { id: "service-catalog", baseline: true, passed: ok.files["service.yaml"].includes("owner: core-eng") },
    { id: "ci-generated", baseline: true, passed: ci.includes("actions/checkout@v4") },
    { id: "dockerfile-present", baseline: true, passed: ok.files["Dockerfile"].includes("FROM node:22-alpine") },
    { id: "least-privilege", baseline: false, passed: ci.includes("contents: read") },
    { id: "concurrency-cancel", baseline: false, passed: ci.includes("cancel-in-progress: true") },
    { id: "dependency-cache", baseline: false, passed: ci.includes("cache:") },
    { id: "parallel-shards", baseline: false, passed: ci.includes("shard: [1, 2, 3, 4]") },
    { id: "flaky-retry", baseline: false, passed: ci.includes("max-attempts: 2") },
    { id: "non-root-user", baseline: false, passed: ok.files["Dockerfile"].includes("USER nonroot") },
    { id: "argocd-manifest", baseline: false, passed: ok.files["deploy/argocd-application.yaml"].includes("selfHeal: true") },
    { id: "reject-traversal", baseline: false, passed: throwsCode(() => scaffoldGoldenPath({ ...base, name: "../bad" }), "MALFORMED_INPUT") },
    { id: "reject-collision", baseline: false, passed: throwsCode(() => scaffoldGoldenPath(base, ["service.yaml"]), "COLLISION") },
  ];
  const passed = cases.filter((c) => c.passed).length;
  return {
    total: cases.length, baselinePassed: cases.filter((c) => c.baseline).length,
    passed, failed: cases.length - passed, durationMs: Math.round((performance.now() - start) * 1000) / 1000, cases,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(JSON.stringify(runGoldenPathEval(), null, 2));
}
