"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import {
  initialStudentRecordActionState,
  type StudentRecordActionState,
} from "@/features/records/action-states";

export type StudentRecordFormField =
  | {
      kind: "hidden";
      name: string;
      value: string;
    }
  | {
      kind: "text";
      name: string;
      label: string;
      defaultValue?: string;
      maxLength?: number;
    }
  | {
      kind: "email";
      name: string;
      label: string;
      defaultValue?: string;
      maxLength?: number;
      visibleWhen?: { field: string; checked: boolean };
    }
  | {
      kind: "checkbox";
      name: string;
      label: string;
      defaultChecked?: boolean;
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
  previousState: StudentRecordActionState,
  formData: FormData,
) => Promise<StudentRecordActionState>;

function fieldError(
  fieldErrors: Record<string, string[]> | undefined,
  name: string,
) {
  return fieldErrors?.[name]?.[0] ?? null;
}

function FieldControl({
  field,
  fieldErrors,
  checkedValues,
  onCheckedChange,
}: {
  field: StudentRecordFormField;
  fieldErrors: Record<string, string[]> | undefined;
  checkedValues: Record<string, boolean>;
  onCheckedChange: (name: string, checked: boolean) => void;
}) {
  if (field.kind === "hidden") {
    return <input name={field.name} type="hidden" value={field.value} />;
  }

  const visibleWhen = "visibleWhen" in field ? field.visibleWhen : undefined;
  if (visibleWhen && checkedValues[visibleWhen.field] !== visibleWhen.checked) {
    return null;
  }

  const error = fieldError(fieldErrors, field.name);
  const inputClassName =
    "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <label className="grid gap-1 text-sm font-medium" key={field.name}>
      {field.kind === "checkbox" ? null : field.label}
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
      ) : field.kind === "checkbox" ? (
        <span className="flex min-h-10 items-center gap-2 rounded-md border border-input bg-background px-3">
          <input
            className="size-4 rounded border-input"
            defaultChecked={field.defaultChecked}
            name={field.name}
            onChange={(event) =>
              onCheckedChange(field.name, event.currentTarget.checked)
            }
            type="checkbox"
          />
          <span>{field.label}</span>
        </span>
      ) : (
        <input
          className={inputClassName}
          defaultValue={field.defaultValue ?? ""}
          maxLength={
            field.kind === "text" || field.kind === "email"
              ? field.maxLength
              : undefined
          }
          name={field.name}
          type={
            field.kind === "date"
              ? "date"
              : field.kind === "email"
                ? "email"
                : "text"
          }
        />
      )}
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </label>
  );
}

export function StudentRecordForm({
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
  fields: StudentRecordFormField[];
  submitLabel: string;
  pendingLabel: string;
  title?: string;
  description?: string;
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    action,
    initialStudentRecordActionState,
  );
  const [checkedValues, setCheckedValues] = useState(() =>
    Object.fromEntries(
      fields
        .filter((field) => field.kind === "checkbox")
        .map((field) => [field.name, Boolean(field.defaultChecked)]),
    ),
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
            checkedValues={checkedValues}
            field={field}
            fieldErrors={error?.fieldErrors}
            key={field.name}
            onCheckedChange={(name, checked) =>
              setCheckedValues((current) => ({
                ...current,
                [name]: checked,
              }))
            }
          />
        ))}
      </div>

      <PendingButton pendingLabel={pendingLabel}>{submitLabel}</PendingButton>
    </form>
  );
}
