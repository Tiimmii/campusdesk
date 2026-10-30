import type { BalanceStatus } from "@/features/finance/balance-list-query";

export const FINANCE_CATEGORY_STATUS_LABELS: Record<
  "active" | "archived",
  string
> = {
  active: "Active",
  archived: "Archived",
};

export const FEE_STRUCTURE_STATUS_LABELS: Record<
  "active" | "archived",
  string
> = {
  active: "Active",
  archived: "Archived",
};

export const BALANCE_STATUS_LABELS: Record<BalanceStatus, string> = {
  paid: "Paid",
  partial: "Partially paid",
  unpaid: "Unpaid",
  no_fees: "No fees due",
};
