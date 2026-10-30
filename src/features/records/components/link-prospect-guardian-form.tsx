"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import { initialProspectRecordActionState } from "@/features/records/prospect-action-states";
import { linkProspectGuardian } from "@/features/records/prospect-actions";

export function LinkProspectGuardianForm({
  tenantId,
  tenantSlug,
  prospectId,
  guardianOptions,
  onSuccess,
}: {
  tenantId: string;
  tenantSlug: string;
  prospectId: string;
  guardianOptions: { value: string; label: string }[];
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    linkProspectGuardian,
    initialProspectRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok && state.data.id) {
      toast.success(state.message ?? "Linked.");
      onSuccess?.();
    } else if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state, onSuccess]);

  const inputClassName =
    "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";

  const guardianErrorId = "link-prospect-guardian-guardian-error";
  const relationshipErrorId = "link-prospect-guardian-relationship-error";

  return (
    <form action={formAction}>
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="prospectId" type="hidden" value={prospectId} />

      <fieldset className="grid gap-3 rounded-lg border border-dashed p-4 md:grid-cols-[1fr_1fr_auto_auto]">
        <legend className="px-1 text-sm font-semibold">Link a guardian</legend>

        <label className="grid gap-1 text-sm font-medium">
          Guardian
          <select
            aria-describedby={
              error?.fieldErrors?.guardianId?.[0] ? guardianErrorId : undefined
            }
            className={inputClassName}
            defaultValue=""
            name="guardianId"
          >
            <option disabled value="">
              Choose a guardian
            </option>
            {guardianOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {error?.fieldErrors?.guardianId?.[0] ? (
            <span className="text-sm text-destructive" id={guardianErrorId}>
              {error.fieldErrors.guardianId[0]}
            </span>
          ) : null}
        </label>

        <label className="grid gap-1 text-sm font-medium">
          Relationship
          <input
            aria-describedby={
              error?.fieldErrors?.relationshipLabel?.[0]
                ? relationshipErrorId
                : undefined
            }
            className={inputClassName}
            maxLength={60}
            name="relationshipLabel"
            placeholder="Mother, Father, Guardian..."
            type="text"
          />
          {error?.fieldErrors?.relationshipLabel?.[0] ? (
            <span className="text-sm text-destructive" id={relationshipErrorId}>
              {error.fieldErrors.relationshipLabel[0]}
            </span>
          ) : null}
        </label>

        <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium">
          <input name="isPrimaryContact" type="checkbox" />
          Primary contact
        </label>

        <div className="self-end pb-1">
          <PendingButton pendingLabel="Linking" size="sm" variant="outline">
            Link guardian
          </PendingButton>
        </div>
      </fieldset>
    </form>
  );
}
