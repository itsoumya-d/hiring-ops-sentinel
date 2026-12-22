import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GoldenPathError,
  runGoldenPathEval,
  scaffoldGoldenPath,
  writeGoldenPath,
  type GoldenPathSpec,
} from "../src/golden_path.ts";

const validSpec: GoldenPathSpec = {
  name: "billing-events",
  runtime: "node",
  owner: "platform-team",
  tier: "tier-1",
  enableCache: true,
  parallelShards: 4,
  flakyRetries: 1,
  deployTarget: "argocd",
};

describe("golden_path", () => {
  it("normal case: generates least-privilege cached parallel CI, catalog metadata, non-root Dockerfile, and Argo CD manifest", () => {
    const out = scaffoldGoldenPath(validSpec);
    assert.equal(out.serviceName, "billing-events");
    assert.ok(out.files["service.yaml"].includes("owner: platform-team"));
    assert.ok(out.files[".github/workflows/ci.yml"].includes("permissions:\n  contents: read"));
    assert.ok(out.files[".github/workflows/ci.yml"].includes("cache:"));
    assert.ok(out.files[".github/workflows/ci.yml"].includes("shard: [1, 2, 3, 4]"));
    assert.ok(out.files[".github/workflows/ci.yml"].includes("max-attempts: 2"));
    assert.ok(out.files[".github/workflows/ci.yml"].includes("cancel-in-progress: true"));
    assert.ok(out.files["Dockerfile"].includes("USER nonroot"));
    assert.ok(out.files["deploy/argocd-application.yaml"].includes("kind: Application"));
    assert.ok(out.files["deploy/argocd-application.yaml"].includes("name: billing-events"));
  });

  it("empty input: rejects missing service name or owner with typed EMPTY_INPUT error", () => {
    assert.throws(
      () => scaffoldGoldenPath({ ...validSpec, name: "   " }),
      (err: unknown) => err instanceof GoldenPathError && err.code === "EMPTY_INPUT",
    );
    assert.throws(
      () => scaffoldGoldenPath({ ...validSpec, owner: "" }),
      (err: unknown) => err instanceof GoldenPathError && err.code === "EMPTY_INPUT",
    );
  });

  it("malformed input: rejects non-DNS slug, path traversal, and unsupported runtime", () => {
    assert.throws(
      () => scaffoldGoldenPath({ ...validSpec, name: "../escape" }),
      (err: unknown) => err instanceof GoldenPathError && err.code === "MALFORMED_INPUT",
    );
    assert.throws(
      () => scaffoldGoldenPath({ ...validSpec, name: "Bad_Name!" }),
      (err: unknown) => err instanceof GoldenPathError && err.code === "MALFORMED_INPUT",
    );
    assert.throws(
      () => scaffoldGoldenPath({ ...validSpec, runtime: "cobol" as "node" }),
      (err: unknown) => err instanceof GoldenPathError && err.code === "MALFORMED_INPUT",
    );
  });

  it("boundary values: enforces parallelShards 1..16 and flakyRetries 0..3 and omits Argo CD when github-actions only", () => {
    const minOut = scaffoldGoldenPath({
      ...validSpec,
      enableCache: false,
      parallelShards: 1,
      flakyRetries: 0,
      deployTarget: "github-actions",
    });
    assert.equal("deploy/argocd-application.yaml" in minOut.files, false);
    assert.equal(minOut.files[".github/workflows/ci.yml"].includes("cache:"), false);
    assert.equal(minOut.files[".github/workflows/ci.yml"].includes("max-attempts:"), false);

    assert.throws(
      () => scaffoldGoldenPath({ ...validSpec, parallelShards: 0 }),
      (err: unknown) => err instanceof GoldenPathError && err.code === "BOUNDARY_EXCEEDED",
    );
    assert.throws(
      () => scaffoldGoldenPath({ ...validSpec, parallelShards: 17 }),
      (err: unknown) => err instanceof GoldenPathError && err.code === "BOUNDARY_EXCEEDED",
    );
    assert.throws(
      () => scaffoldGoldenPath({ ...validSpec, flakyRetries: 4 }),
      (err: unknown) => err instanceof GoldenPathError && err.code === "BOUNDARY_EXCEEDED",
    );
  });

  it("collision and dependency failure: rejects existing paths and wraps failing writer with TEMPLATE_IO_FAILED", () => {
    assert.throws(
      () => scaffoldGoldenPath(validSpec, ["service.yaml"]),
      (err: unknown) => err instanceof GoldenPathError && err.code === "COLLISION",
    );
    assert.throws(
      () =>
        writeGoldenPath(validSpec, "/tmp/unused", () => {
          throw new Error("read-only filesystem");
        }),
      (err: unknown) =>
        err instanceof GoldenPathError &&
        err.code === "TEMPLATE_IO_FAILED" &&
        err.message.includes("read-only filesystem"),
    );
  });

  it("invariant: deterministic output across repeated calls with zero path traversal or write-all permissions", () => {
    const first = scaffoldGoldenPath({ ...validSpec, runtime: "python" });
    const second = scaffoldGoldenPath({ ...validSpec, runtime: "python" });
    assert.deepEqual(first.files, second.files);
    for (const path of Object.keys(first.files)) {
      assert.equal(path.startsWith("/"), false);
      assert.equal(path.includes(".."), false);
    }
    assert.equal(first.files[".github/workflows/ci.yml"].includes("write-all"), false);
  });

  it("fixed 12-case eval suite reaches 12/12 from 3/12 naive baseline", () => {
    const report = runGoldenPathEval();
    assert.equal(report.total, 12);
    assert.equal(report.baselinePassed, 3);
    assert.equal(report.passed, 12);
    assert.equal(report.failed, 0);
  });
});
