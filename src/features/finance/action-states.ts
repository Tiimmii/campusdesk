import { ok } from "@/lib/errors/action-result";
import type { FinanceActionState } from "@/features/finance/finance-actions";

export const initialFinanceActionState: FinanceActionState = ok({ id: "" });
