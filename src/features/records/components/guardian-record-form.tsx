"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import { cn } from "@/lib/utils";
import {
  initialGuardianRecordActionState,
  type GuardianRecordActionState,
} from "@/features/records/guardian-action-states";

export type GuardianRecordFormField =
  | {
      kind: "text";
      name: string;
      label: string;
      defaultValue?: string;
      maxLength?: number;
      readOnly?: boolean;
      helpText?: string;
      required?: boolean;
    }
  | {
      kind: "checkbox";
      name: string;
      label: string;
      defaultChecked?: boolean;
      helpText?: string;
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

// Live feedback (2026-09-03): this form had no per-field required concept
// and no dirty-check at all - submittable completely empty AND freely
// resubmittable unchanged. Mirrors FeeCategoryPaymentPlanRow's
// isValid/isDirty pattern (project-context.md's UI standard), generalized
// across an arbitrary field array rather than a fixed field set - a text/
// select field can opt in via `required: true`; checkboxes are never
// required here (no current caller needs that).
type FieldValue = string | boolean;

function initialFieldValues(
  fields: GuardianRecordFormField[],
): Record<string, FieldValue> {
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      field.kind === "checkbox"
        ? (field.defaultChecked ?? false)
        : (field.defaultValue ?? ""),
    ]),
  );
}

type ActionFn = (
  previousState: GuardianRecordActionState,
  formData: FormData,
) => Promise<GuardianRecordActionState>;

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
  field: GuardianRecordFormField;
  fieldErrors: Record<string, string[]> | undefined;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
}) {
  const error = fieldError(fieldErrors, field.name);
  const inputClassName =
    "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <label
      className={cn(
        "grid gap-1 text-sm font-medium",
        // User-reported: the checkbox used to share a grid row with
        // whatever field came next (e.g. Status), looking clumped in the
        // 2-column layout - give it the full row to itself.
        field.kind === "checkbox" && "md:col-span-2",
      )}
      key={field.name}
    >
      {field.kind === "checkbox" ? null : field.label}
      {field.kind === "select" ? (
        <select
          className={inputClassName}
          name={field.name}
          onChange={(e) => onChange(e.target.value)}
          required={field.required}
          value={value as string}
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
      ) : field.kind === "checkbox" ? (
        <span className="flex min-h-10 flex-col justify-center gap-1 rounded-md border border-input bg-background px-3 py-2">
          <span className="flex items-center gap-2">
            <input
              checked={value as boolean}
              className="size-4 rounded border-input"
              name={field.name}
              onChange={(e) => onChange(e.target.checked)}
              type="checkbox"
            />
            <span>{field.label}</span>
          </span>
          {field.helpText ? (
            <span className="text-xs text-muted-foreground">
              {field.helpText}
            </span>
          ) : null}
        </span>
      ) : (
        <input
          className={
            field.readOnly ? `${inputClassName} bg-muted/50` : inputClassName
          }
          maxLength={field.maxLength}
          name={field.name}
          onChange={(e) => onChange(e.target.value)}
          readOnly={field.readOnly}
          required={field.required}
          type="text"
          value={value as string}
        />
      )}
      {field.kind === "text" && field.helpText ? (
        <span className="text-xs text-muted-foreground">{field.helpText}</span>
      ) : null}
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </label>
  );
}

export function GuardianRecordForm({
  action,
  tenantId,
  tenantSlug,
  id,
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
  fields: GuardianRecordFormField[];
  submitLabel: string;
  pendingLabel: string;
  title?: string;
  description?: string;
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    action,
    initialGuardianRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  const [values, setValues] = useState<Record<string, FieldValue>>(() =>
    initialFieldValues(fields),
  );
  const [lastSaved, setLastSaved] = useState<Record<string, FieldValue>>(() =>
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

  function setFieldValue(name: string, value: FieldValue) {
    setValues((prev) => ({ ...prev, [name]: value }));
  }

  const isValid = fields.every((field) => {
    if (field.kind === "checkbox" || !field.required) return true;
    const value = values[field.name];
    return typeof value === "string" && value.trim().length > 0;
  });

  const isDirty = fields.some(
    (field) => values[field.name] !== lastSaved[field.name],
  );

  return (
    <form action={formAction} className="space-y-4 rounded-lg border p-4">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      {id ? <input name="id" type="hidden" value={id} /> : null}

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
