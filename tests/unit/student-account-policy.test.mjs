import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resolveStudentAccountDecision } from "../../src/features/records/student-account-policy.ts";

describe("resolveStudentAccountDecision", () => {
  it("skips accounts when disabled and no account is requested", () => {
    assert.deepEqual(resolveStudentAccountDecision("disabled", false), {
      kind: "skip",
    });
  });

  it("rejects account requests when disabled without rejecting the record", () => {
    assert.deepEqual(resolveStudentAccountDecision("disabled", true), {
      kind: "reject",
      reason:
        "This tenant does not allow student login accounts. The student record was created without one.",
    });
  });

  it("enforces account creation when required regardless of input", () => {
    assert.deepEqual(resolveStudentAccountDecision("required", false), {
      kind: "create",
    });
    assert.deepEqual(resolveStudentAccountDecision("required", true), {
      kind: "create",
    });
  });

  it("respects optional tenant choice", () => {
    assert.deepEqual(resolveStudentAccountDecision("optional", false), {
      kind: "skip",
    });
    assert.deepEqual(resolveStudentAccountDecision("optional", true), {
      kind: "create",
    });
  });
});
