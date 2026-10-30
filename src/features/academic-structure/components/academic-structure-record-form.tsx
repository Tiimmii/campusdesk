"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import {
  initialAcademicStructureActionState,
  type AcademicStructureActionState,
} from "@/features/academic-structure/action-states";

export type AcademicStructureFormField =
  | {
      kind: "text";
      name: string;
      label: string;
      defaultValue?: string;
      maxLength?: number;
    }
  | {
      kind: "number";
      name: string;
      label: string;
      defaultValue?: number;
      min?: number;
      max?: number;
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
  previousState: AcademicStructureActionState,
  formData: FormData,
) => Promise<AcademicStructureActionState>;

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
  field: AcademicStructureFormField;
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
          max={field.kind === "number" ? field.max : undefined}
          maxLength={field.kind === "text" ? field.maxLength : undefined}
          min={field.kind === "number" ? field.min : undefined}
          name={field.name}
          type={
            field.kind === "date"
              ? "date"
              : field.kind === "number"
                ? "number"
                : "text"
          }
        />
      )}
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </label>
  );
}

export function AcademicStructureRecordForm({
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
  fields: AcademicStructureFormField[];
  submitLabel: string;
  pendingLabel: string;
  title?: string;
  description?: string;
  onSuccess?: () => void;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    action,
    initialAcademicStructureActionState,
  );
  const error = state.ok === false ? state.error : null;
  const success = state.ok === true && state.data.id ? state : null;

  // Bug fix: the create/edit forms here are server-rendered siblings of
  // the client-fetched table above them (see use-academic-structure-list.ts)
  // - a successful save previously only revalidated the Next.js cache
  // server-side, which the client table's own useState-seeded list never
  // picks up on its own. router.refresh() re-runs the Server Component
  // (recomputing the table's initialList prop with fresh data), and the
  // hook's own effect syncs that prop change into the visible list -
  // together these are what actually make a save show up without a full
  // page reload. Mirrors assessment-grading-form.tsx's identical fix.
  //
  // Bug fix (second pass): a caller that already passes onSuccess (e.g.
  // Subjects' edit sheet, which wires onSuccess={refetch}) must NOT also
  // get router.refresh() - both were firing and independently calling
  // setList with their own fetch result, racing to be the one that "wins"
  // and is left on screen. Reported live: editing a subject's department
  // showed the "Record updated" success message but the UI never visibly
  // picked up the change. onSuccess (a direct, purpose-built client
  // refetch) is strictly the better of the two when available - only fall
  // back to router.refresh() for callers that don't have one yet
  // (Sessions/Terms/Levels/Departments still use the older inline
  // create-or-edit swap with no client refetch of their own).
  useEffect(() => {
    if (state.ok) {
      if (onSuccess) {
        onSuccess();
      } else {
        router.refresh();
      }
    }
  }, [state, router, onSuccess]);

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

      {error && !error.fieldErrors ? (
        <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
      ) : null}

      {success ? (
        <FeedbackMessage tone="success">
          {success.message ?? "Saved."}
        </FeedbackMessage>
      ) : null}

      <PendingButton pendingLabel={pendingLabel}>{submitLabel}</PendingButton>
    </form>
  );
}
