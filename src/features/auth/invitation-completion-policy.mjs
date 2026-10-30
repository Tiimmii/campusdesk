// Pure decision logic for completeInitialAdminInvitationAction, extracted so
// the RPC-outcome branching can be tested directly without mocking Supabase
// or next/navigation's redirect().

export function decideActivationOutcome({ rpcError, row }) {
  if (!rpcError && row?.outcome === "not_invited") {
    // Nothing to activate for this session - most likely a benign
    // double-submit race where a previous request already completed
    // activation. The password mutation already succeeded, so this is
    // truthful and reuses the exact redirect ordinary recovery already uses,
    // rather than introducing a new status value.
    return {
      kind: "not_invited",
      redirectTo: "/sign-in?status=password-updated",
    };
  }

  if (rpcError || !row || row.outcome !== "activated" || !row.tenant_slug) {
    return {
      kind: "failed",
      redirectTo: "/sign-in?status=activation-incomplete",
      auditData: {
        rpcErrorMessage: rpcError?.message ?? null,
        rpcOutcome: row?.outcome ?? null,
      },
    };
  }

  return {
    kind: "activated",
    redirectTo: `/${row.tenant_slug}?status=account-activated`,
  };
}
