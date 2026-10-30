"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import {
  initialStaffRecordActionState,
  type StaffRecordActionState,
} from "@/features/records/staff-action-states";

export type StaffRecordFormField =
  | {
      kind: "text";
      name: string;
      label: string;
      defaultValue?: string;
      maxLength?: number;
      required?: boolean;
    }
  | {
      kind: "date";
      name: string;
      label: string;
      defaultValue?: string | null;
      required?: boolean;
    }
  | {
      kind: "select";
      name: string;
      label: string;
      defaultValue?: string;
      placeholder?: string;
      options: { value: string; label: string }[];
      required?: boolean;
    };

// Live feedback (2026-09-03): mirrors guardian-record-form.tsx's identical
// fix - this form had no per-field required concept and no dirty-check,
// submittable completely empty AND freely resubmittable unchanged. Mirrors
// FeeCategoryPaymentPlanRow's isValid/isDirty pattern (project-context.md's
// UI standard), generalized across an arbitrary field array.
function initialFieldValues(
  fields: StaffRecordFormField[],
): Record<string, string> {
  return Object.fromEntries(fields.map((f) => [f.name, f.defaultValue ?? ""]));
}

type ActionFn = (
  previousState: StaffRecordActionState,
  formData: FormData,
) => Promise<StaffRecordActionState>;

function fieldError(
  fieldErrors: Record<string, string[]> | undefined,
  name: string,
) {
  return fieldErrors?.[name]?.[0] ?? null;
}

function FieldControl({
  field,
  fieldErrors,
  value,
  onChange,
}: {
  field: StaffRecordFormField;
  fieldErrors: Record<string, string[]> | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  const error = fieldError(fieldErrors, field.name);
  const inputClassName =
    "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <label className="grid gap-1 text-sm font-medium" key={field.name}>
      {field.label}
      {field.kind === "select" ? (
        <select
          className={inputClassName}
          name={field.name}
          onChange={(e) => onChange(e.target.value)}
          required={field.required}
          value={value}
        >
          {field.placeholder ? (
            <option disabled value="">
              {field.placeholder}
            </option>
          ) : null}
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={inputClassName}
          maxLength={field.kind === "text" ? field.maxLength : undefined}
          name={field.name}
          onChange={(e) => onChange(e.target.value)}
          required={field.required}
          type={field.kind === "date" ? "date" : "text"}
          value={value}
        />
      )}
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </label>
  );
}

export function StaffRecordForm({
  action,
  tenantId,
  tenantSlug,
  id,
  membershipId,
  fields,
  submitLabel,
  pendingLabel,
  title,
  description,
  onSuccess,
}: {
  action: ActionFn;
  tenantId: string;
  tenantSlug: string;
  id?: string;
  membershipId?: string;
  fields: StaffRecordFormField[];
  submitLabel: string;
  pendingLabel: string;
  title?: string;
  description?: string;
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    action,
    initialStaffRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  const [values, setValues] = useState<Record<string, string>>(() =>
    initialFieldValues(fields),
  );
  const [lastSaved, setLastSaved] = useState<Record<string, string>>(() =>
    initialFieldValues(fields),
  );

  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok && state.data.id) {
      toast.success(state.message ?? "Saved.");
      setLastSaved(values);
      onSuccess?.();
    } else if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, onSuccess]);

  function setFieldValue(name: string, value: string) {
    setValues((prev) => ({ ...prev, [name]: value }));
  }

  const isValid = fields.every((field) => {
    if (!field.required) return true;
    return values[field.name].trim().length > 0;
  });

  const isDirty = fields.some(
    (field) => values[field.name] !== lastSaved[field.name],
  );

  return (
    <form action={formAction} className="space-y-4 rounded-lg border p-4">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      {id ? <input name="id" type="hidden" value={id} /> : null}
      {membershipId ? (
        <input name="membershipId" type="hidden" value={membershipId} />
      ) : null}

      {title ? (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">{title}</h3>
          {description ? (
            <p className="text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {fields.map((field) => (
          <FieldControl
            field={field}
            fieldErrors={error?.fieldErrors}
            key={field.name}
            onChange={(value) => setFieldValue(field.name, value)}
            value={values[field.name]}
          />
        ))}
      </div>

      <PendingButton
        disabled={!isValid || !isDirty}
        pendingLabel={pendingLabel}
      >
        {submitLabel}
      </PendingButton>
    </form>
  );
}
