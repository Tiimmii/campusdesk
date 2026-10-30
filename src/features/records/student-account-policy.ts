export type StudentAccountRequirement = "required" | "optional" | "disabled";

export type StudentAccountDecision =
  | { kind: "skip" }
  | { kind: "create" }
  | { kind: "reject"; reason: string };

export function resolveStudentAccountDecision(
  requirement: StudentAccountRequirement,
  requestAccount: boolean,
): StudentAccountDecision {
  if (requirement === "disabled") {
    return requestAccount
      ? {
          kind: "reject",
          reason:
            "This tenant does not allow student login accounts. The student record was created without one.",
        }
      : { kind: "skip" };
  }

  if (requirement === "required") {
    return { kind: "create" };
  }

  return requestAccount ? { kind: "create" } : { kind: "skip" };
}
