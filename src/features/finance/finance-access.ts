// Shared by every /finance* page so the four permission derivations can
// never quietly diverge between routes the way the raw boolean expressions
// already had (finance/page.tsx and finance/fees/page.tsx each computed
// "reads fees" with an identical but independently-typed-out expression).
export function deriveFinanceAccess(permissionCodes: string[]) {
  return {
    canReadFees: permissionCodes.some((code) =>
      ["finance.fees.read", "finance.fees.manage"].includes(code),
    ),
    canManageFees: permissionCodes.includes("finance.fees.manage"),
    canReadBalances: permissionCodes.includes("finance.balances.read"),
    canViewReports: permissionCodes.includes("finance.reports.read"),
    canManageSubaccount: permissionCodes.includes("finance.subaccount.manage"),
  };
}
