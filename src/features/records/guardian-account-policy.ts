export type GuardianAccountRequirement = "required" | "optional" | "disabled";

export type GuardianAccountDecision =
  | { kind: "skip" }
  | { kind: "create" }
  | { kind: "reject"; reason: string };

export function resolveGuardianAccountDecision(
  requirement: GuardianAccountRequirement,
  requestAccount: boolean,
): GuardianAccountDecision {
  if (requirement === "disabled") {
    return requestAccount
      ? {
          kind: "reject",
          reason:
            "This tenant does not allow guardian login accounts. The guardian record was saved without one.",
        }
      : { kind: "skip" };
  }

  if (requirement === "required") {
    return { kind: "create" };
  }

  return requestAccount ? { kind: "create" } : { kind: "skip" };
}
