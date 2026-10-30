"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import { initialFinanceActionState } from "@/features/finance/action-states";
import {
  setFeeCategoryPaymentPlan,
  type FinanceActionState,
} from "@/features/finance/finance-actions";
import {
  MAX_INSTALLMENTS,
  setFeeCategoryPaymentPlanSchema,
} from "@/features/finance/finance-schemas";
import { fetchFeeCategoryPaymentPlans } from "@/features/finance/finance-list-query";
import type { FinanceCategoryRow } from "@/features/finance/finance-queries";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

const percentageInputClass =
  "h-9 w-20 rounded-md border border-input bg-background px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Live feedback (2026-09-03): the previous version asked a School
// Administrator to type a raw comma-separated string ("60,40") by hand -
// a real error trap (typos, totals that silently don't add to 100, no
// feedback until after clicking Save). Rebuilt as a proper per-installment
// row list with live sum validation and add/remove controls; the
// underlying wire format (a comma-separated string, set_fee_category_
// payment_plan's own contract) is unchanged - this component just stops
// asking a human to construct that string by hand.
function sumPercentages(values: number[]) {
  return Math.round(values.reduce((total, n) => total + n, 0) * 100) / 100;
}

// Story 11.4: deliberately its own small section, not bolted onto
// CategoryManager - that component's whole point is staying kind-agnostic
// and Paystack/feature-unaware (Story 11.3's own established principle).
function FeeCategoryPaymentPlanRow({
  tenantId,
  tenantSlug,
  feeCategory,
  installmentPercentages,
}: {
  tenantId: string;
  tenantSlug: string;
  feeCategory: FinanceCategoryRow;
  installmentPercentages: number[] | null;
}) {
  const [state, formAction] = useActionState(
    setFeeCategoryPaymentPlan,
    initialFinanceActionState,
  );
  const [split, setSplit] = useState(
    () => (installmentPercentages?.length ?? 1) > 1,
  );
  const [installments, setInstallments] = useState<number[]>(
    () => installmentPercentages ?? [100],
  );
  const [clientError, setClientError] = useState<string | null>(null);

  // Live feedback (2026-09-03): Save stayed clickable even immediately
  // after a successful save, with nothing actually changed - tracks the
  // last-saved shape separately from the fetched initial prop (which never
  // updates after a save) so Save disables again once the current state
  // matches what's already persisted, not just when it's mathematically
  // valid.
  const [lastSavedSplit, setLastSavedSplit] = useState(
    () => (installmentPercentages?.length ?? 1) > 1,
  );
  const [lastSavedInstallments, setLastSavedInstallments] = useState<number[]>(
    () => installmentPercentages ?? [100],
  );

  // Code review fix: set_fee_category_payment_plan is a plain upsert keyed
  // on (tenant_id, fee_category_id), so plan_id is IDENTICAL across every
  // save of the same category - comparing state.data.id (the established
  // convention elsewhere in this codebase, e.g. category-manager.tsx) never
  // fires again after the first successful save here. Compare the state
  // object's own identity instead - useActionState always produces a new
  // object on every dispatch, even when its content is unchanged. Seed the
  // ref with the initial state so the very first render (before any real
  // submission) doesn't fire a spurious "Saved." toast.
  const handledStateRef = useRef<FinanceActionState>(initialFinanceActionState);

  useEffect(() => {
    if (state === handledStateRef.current) return;
    handledStateRef.current = state;

    if (state.ok && state.data.id) {
      toast.success(state.message ?? "Saved.");
      // Deliberately captures whatever split/installments are as of THIS
      // render, not re-run when they change - this effect only fires on a
      // real submission response, and React always calls the latest
      // closure when it does, so there is no actual staleness here despite
      // the narrower dependency array below.
      setLastSavedSplit(split);
      setLastSavedInstallments(installments);
      return;
    }
    // Code review fix: this used to only toast when fieldErrors was
    // entirely absent - but a server error keyed to a DIFFERENT field
    // (e.g. FEE_CATEGORY_PAYMENT_PLAN_CATEGORY_NOT_FOUND, which maps to
    // fieldErrors.feeCategoryId, not installmentPercentages) has
    // fieldErrors present yet nothing rendered for THIS field - so neither
    // the inline message nor a toast ever fired. Toast for any error not
    // specifically attached to installmentPercentages instead.
    if (!state.ok && !state.error.fieldErrors?.installmentPercentages) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const fieldError =
    state.ok === false
      ? state.error.fieldErrors?.installmentPercentages?.[0]
      : null;

  const total = sumPercentages(installments);
  const isValid =
    installments.length > 0 &&
    installments.every((n) => Number.isFinite(n) && n > 0) &&
    total === 100;
  const isDirty =
    split !== lastSavedSplit ||
    installments.length !== lastSavedInstallments.length ||
    installments.some((value, i) => value !== lastSavedInstallments[i]);

  // What actually gets submitted - the exact wire format set_fee_category_
  // payment_plan's schema already expects, built here instead of typed by
  // hand.
  const installmentPercentagesText = installments.join(",");

  function updateInstallment(index: number, rawValue: string) {
    setInstallments((prev) =>
      prev.map((value, i) => (i === index ? Number(rawValue) : value)),
    );
  }

  function addInstallment() {
    setInstallments((prev) =>
      prev.length >= MAX_INSTALLMENTS ? prev : [...prev, 0],
    );
  }

  function removeInstallment(index: number) {
    setInstallments((prev) => prev.filter((_, i) => i !== index));
  }

  function toggleSplit(checked: boolean) {
    setSplit(checked);
    setClientError(null);
    if (!checked) {
      setInstallments([100]);
    } else if (installments.length < 2) {
      // A sensible starting point once "split" is turned on, matching this
      // section's own worked example (60/40) - not a real recommendation,
      // just something more useful to edit from than [0, 0].
      setInstallments([60, 40]);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    // Subtask 3.1's own requirement: parse and validate client-side before
    // submitting, for immediate feedback - reuses the exact same schema
    // set_fee_category_payment_plan's Server Action parses with, so there
    // is only ever one place this validation logic lives. The server
    // remains the actual authority regardless of what this check allows
    // through.
    const parsed = setFeeCategoryPaymentPlanSchema.safeParse({
      tenantId,
      tenantSlug,
      feeCategoryId: feeCategory.id,
      installmentPercentages: installmentPercentagesText,
    });
    if (!parsed.success) {
      event.preventDefault();
      setClientError(
        parsed.error.issues[0]?.message ?? "Check the percentages entered.",
      );
      return;
    }
    setClientError(null);
  }

  return (
    <li className="flex flex-col gap-3 border-b p-4 last:border-b-0">
      <p className="font-medium">{feeCategory.name}</p>

      <form action={formAction} className="space-y-3" onSubmit={handleSubmit}>
        <input name="tenantId" type="hidden" value={tenantId} />
        <input name="tenantSlug" type="hidden" value={tenantSlug} />
        <input name="feeCategoryId" type="hidden" value={feeCategory.id} />
        <input
          name="installmentPercentages"
          type="hidden"
          value={installmentPercentagesText}
        />

        <label className="flex items-center gap-2 text-sm">
          <input
            checked={split}
            className="size-4"
            onChange={(event) => toggleSplit(event.target.checked)}
            type="checkbox"
          />
          Split into installments
        </label>

        {!split ? (
          <p className="text-sm text-muted-foreground">
            Paid in full, in one payment.
          </p>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              {installments.map((value, index) => (
                <div className="flex items-center gap-1" key={index}>
                  <label className="flex items-center gap-1 text-sm">
                    <span className="sr-only">
                      {feeCategory.name} installment {index + 1} percentage
                    </span>
                    <input
                      className={percentageInputClass}
                      inputMode="decimal"
                      min="0.01"
                      onChange={(event) =>
                        updateInstallment(index, event.target.value)
                      }
                      step="0.01"
                      type="number"
                      value={value === 0 ? "" : value}
                    />
                    <span className="text-muted-foreground">%</span>
                  </label>
                  {installments.length > 1 ? (
                    <button
                      aria-label={`Remove installment ${index + 1}`}
                      className="text-sm text-muted-foreground hover:text-destructive"
                      onClick={() => removeInstallment(index)}
                      type="button"
                    >
                      ✕
                    </button>
                  ) : null}
                </div>
              ))}

              <button
                className="text-sm font-medium text-primary hover:underline disabled:pointer-events-none disabled:opacity-50"
                disabled={installments.length >= MAX_INSTALLMENTS}
                onClick={addInstallment}
                type="button"
              >
                + Add installment
              </button>
            </div>

            <span
              className={
                isValid ? "text-sm text-success" : "text-sm text-destructive"
              }
            >
              Total: {total}%{isValid ? " ✓" : " — must add up to 100%"}
            </span>
          </div>
        )}

        <div className="flex items-center gap-3">
          <PendingButton disabled={!isValid || !isDirty} pendingLabel="Saving">
            Save
          </PendingButton>
          {(clientError ?? fieldError) ? (
            <span className="text-xs text-destructive">
              {clientError ?? fieldError}
            </span>
          ) : null}
        </div>
      </form>
    </li>
  );
}

export function FeeCategoryPaymentPlans({
  tenantId,
  tenantSlug,
  feeCategories,
  canManage,
}: {
  tenantId: string;
  tenantSlug: string;
  feeCategories: FinanceCategoryRow[];
  canManage: boolean;
}) {
  const [plansByFeeCategoryId, setPlansByFeeCategoryId] = useState<
    Map<string, number[]>
  >(new Map());
  // Code review fix: rows previously mounted immediately with an empty
  // plans map, reading their configured percentages via an uncontrolled
  // input's defaultValue - by the time the async fetch below resolved, the
  // rows were already mounted and defaultValue no longer applies, so each
  // page load silently showed "100" instead of the real saved plan. Rows
  // now render only once this fetch has settled (success OR failure), so
  // each row's initial value is correct on its one and only mount.
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const supabase = createBrowserSupabaseClient();
        const rows = await fetchFeeCategoryPaymentPlans(supabase, tenantId);
        if (cancelled) return;
        setPlansByFeeCategoryId(
          new Map(
            rows.map((row) => [row.feeCategoryId, row.installmentPercentages]),
          ),
        );
        setHasLoaded(true);
      } catch {
        if (cancelled) return;
        setLoadError(true);
        setHasLoaded(true);
        toast.error("Couldn't load configured installment plans.");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  if (!canManage) {
    return null;
  }

  const activeCategories = feeCategories.filter(
    (category) => category.status === "active",
  );

  return (
    <div className="rounded-lg border">
      <div className="border-b p-4">
        <h2 className="font-semibold">Installment plans</h2>
        <p className="text-sm text-muted-foreground">
          Let families pay a fee category across multiple installments instead
          of all at once — e.g. Tuition at 60/40, Transport at 30/30/40. Parents
          and students never enter an amount; they always see the next
          installment already worked out for them.
        </p>
      </div>

      {!hasLoaded ? (
        <div className="p-8 text-center text-sm text-muted-foreground">
          Loading…
        </div>
      ) : activeCategories.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">
          Add a fee category first.
        </div>
      ) : (
        <ul>
          {loadError ? (
            <li className="p-4 text-xs text-destructive">
              Couldn&rsquo;t load existing plans — saving below still works, but
              double-check before overwriting a category you meant to leave
              as-is.
            </li>
          ) : null}
          {activeCategories.map((feeCategory) => (
            <FeeCategoryPaymentPlanRow
              feeCategory={feeCategory}
              installmentPercentages={
                plansByFeeCategoryId.get(feeCategory.id) ?? null
              }
              key={feeCategory.id}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
