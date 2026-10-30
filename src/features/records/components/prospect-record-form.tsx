"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import {
  initialProspectRecordActionState,
  type ProspectRecordActionState,
} from "@/features/records/prospect-action-states";

export type ProspectRecordFormField =
  | {
      kind: "text";
      name: string;
      label: string;
      defaultValue?: string;
      maxLength?: number;
    }
  | {
      kind: "date";
      name: string;
      label: string;
      defaultValue?: string | null;
    }
  | {
      kind: "select";
      name: string;
      label: string;
      defaultValue?: string;
      placeholder?: string;
      options: { value: string; label: string }[];
    };

type ActionFn = (
  previousState: ProspectRecordActionState,
  formData: FormData,
) => Promise<ProspectRecordActionState>;

function fieldError(
  fieldErrors: Record<string, string[]> | undefined,
  name: string,
) {
  return fieldErrors?.[name]?.[0] ?? null;
}

function FieldControl({
  field,
  fieldErrors,
}: {
  field: ProspectRecordFormField;
  fieldErrors: Record<string, string[]> | undefined;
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
          defaultValue={field.defaultValue ?? ""}
          name={field.name}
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
          defaultValue={field.defaultValue ?? ""}
          maxLength={field.kind === "text" ? field.maxLength : undefined}
          name={field.name}
          type={field.kind === "date" ? "date" : "text"}
        />
      )}
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </label>
  );
}

export function ProspectRecordForm({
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
  fields: ProspectRecordFormField[];
  submitLabel: string;
  pendingLabel: string;
  title?: string;
  description?: string;
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    action,
    initialProspectRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok && state.data.id) {
      toast.success(state.message ?? "Saved.");
      onSuccess?.();
    } else if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state, onSuccess]);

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
          />
        ))}
      </div>

      <PendingButton pendingLabel={pendingLabel}>{submitLabel}</PendingButton>
    </form>
  );
}
