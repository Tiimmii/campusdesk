"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import { initialGuardianRecordActionState } from "@/features/records/guardian-action-states";
import { linkStudentGuardian } from "@/features/records/guardian-actions";

export function LinkStudentGuardianForm({
  tenantId,
  tenantSlug,
  guardianId,
  studentOptions,
  onSuccess,
}: {
  tenantId: string;
  tenantSlug: string;
  guardianId: string;
  studentOptions: { value: string; label: string }[];
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    linkStudentGuardian,
    initialGuardianRecordActionState,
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

  const studentErrorId = "link-student-guardian-student-error";
  const relationshipErrorId = "link-student-guardian-relationship-error";

  return (
    <form action={formAction}>
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="guardianId" type="hidden" value={guardianId} />

      {/* User-reported: this used to cram Student/Relationship/Primary
          contact/Link button into one 4-column row (md:grid-cols-[1fr_1fr_
          auto_auto]), which only ever renders inside RecordDetailSheet's
          ~512px-wide panel (sm:max-w-lg) - nowhere near enough room for 4
          columns, causing the cramped/clipped layout. Stacked instead:
          each field gets its own full-width row, with the checkbox and
          submit button sharing a final row (both compact enough to fit
          together comfortably). */}
      <fieldset className="grid gap-3 rounded-lg border border-dashed p-4">
        <legend className="px-1 text-sm font-semibold">Link a student</legend>

        <label className="grid gap-1 text-sm font-medium">
          Student
          <select
            aria-describedby={
              error?.fieldErrors?.studentId?.[0] ? studentErrorId : undefined
            }
            className={inputClassName}
            defaultValue=""
            name="studentId"
          >
            <option disabled value="">
              Choose a student
            </option>
            {studentOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {error?.fieldErrors?.studentId?.[0] ? (
            <span className="text-sm text-destructive" id={studentErrorId}>
              {error.fieldErrors.studentId[0]}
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

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input name="isPrimaryContact" type="checkbox" />
            Primary contact
          </label>
          <PendingButton pendingLabel="Linking" size="sm" variant="outline">
            Link student
          </PendingButton>
        </div>
      </fieldset>
    </form>
  );
}
