type ActivationRow = {
  outcome: string;
  tenant_id: string | null;
  tenant_slug: string | null;
  membership_id: string | null;
  profile_id: string | null;
};

type ActivationOutcomeDecision =
  | { kind: "not_invited"; redirectTo: string }
  | {
      kind: "failed";
      redirectTo: string;
      auditData: { rpcErrorMessage: string | null; rpcOutcome: string | null };
    }
  | { kind: "activated"; redirectTo: string };

export function decideActivationOutcome(input: {
  rpcError: { message: string } | null | undefined;
  row: ActivationRow | null;
}): ActivationOutcomeDecision;
