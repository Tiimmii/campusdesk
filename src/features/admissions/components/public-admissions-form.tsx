"use client";

import { type FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import type {
  PublicAdmissionsRequirement,
  PublicAdmissionsTenant,
} from "@/features/admissions/public-portal-queries";

type SubmissionResponse =
  | { ok: true; message: string; prospectId: string }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
        fieldErrors?: Record<string, string[]>;
      };
    };

function fieldError(
  fieldErrors: Record<string, string[]> | undefined,
  name: string,
) {
  return fieldErrors?.[name]?.[0];
}

// Field-kind requirements only ever mark one of these three already-optional
// Prospect columns as required - they are always rendered, matching
// public-portal-schemas.ts's own "absence of a row means optional, not
// hidden" behavior.
function isFieldRequired(
  requirements: PublicAdmissionsRequirement[],
  fieldKey: "email" | "phone" | "date_of_birth",
) {
  return requirements.some(
    (requirement) =>
      requirement.kind === "field" &&
      requirement.fieldKey === fieldKey &&
      requirement.isRequired,
  );
}

export function PublicAdmissionsForm({
  tenant,
  submissionPath,
  requirements,
}: {
  tenant: PublicAdmissionsTenant;
  submissionPath: string;
  requirements: PublicAdmissionsRequirement[];
}) {
  const [values, setValues] = useState<Record<string, string>>({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    dateOfBirth: "",
    guardianFirstName: "",
    guardianLastName: "",
    guardianRelationship: "",
    guardianEmail: "",
    guardianPhone: "",
    website: "",
  });
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, string[]> | undefined
  >();
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const hasErrors = Boolean(
    summaryError || (fieldErrors && Object.keys(fieldErrors).length > 0),
  );

  function updateValue(name: string, value: string) {
    // Entered values are only ever replaced by a fresh keystroke or a
    // successful submit - never cleared on a validation error response, so
    // AC1's "recoverable validation" holds without any extra bookkeeping.
    setValues((current) => ({ ...current, [name]: value }));
  }

  function updateFile(name: string, file: File | null) {
    setFiles((current) => ({ ...current, [name]: file }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setFieldErrors(undefined);
    setSummaryError(null);
    setSuccessMessage(null);

    try {
      const formData = new FormData();
      for (const [name, value] of Object.entries(values)) {
        formData.set(name, value);
      }
      for (const [name, file] of Object.entries(files)) {
        if (file) formData.set(name, file);
      }

      // No Content-Type header set deliberately - the browser sets the
      // multipart boundary itself; setting it manually breaks the upload.
      const response = await fetch(submissionPath, {
        method: "POST",
        body: formData,
      });
      const result = (await response.json()) as SubmissionResponse;

      if (!result.ok) {
        setFieldErrors(result.error.fieldErrors);
        setSummaryError(result.error.message);
        return;
      }

      setSuccessMessage(result.message);
    } catch {
      setSummaryError(
        "We could not submit this application right now. Please try again later.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const accentColor = tenant.branding.accentColor ?? undefined;

  if (successMessage) {
    return (
      <div
        className="rounded-lg border border-[#15803D]/30 bg-[#15803D]/10 p-6 text-sm text-[#15803D] dark:text-[#86EFAC]"
        role="status"
      >
        <p className="font-semibold">Application received</p>
        <p className="mt-1">{successMessage}</p>
        <p className="mt-2">
          This does not create a school account or give you access to the school
          system.
        </p>
      </div>
    );
  }

  return (
    <form className="space-y-6" onSubmit={handleSubmit}>
      {hasErrors ? (
        <div
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
          role="alert"
        >
          <p className="font-semibold">Please review the error summary.</p>
          <p className="mt-1">
            {summaryError ?? "Check the highlighted fields and try again."}
          </p>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="firstName">
            First name
          </label>
          <input
            aria-describedby="firstName-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="firstName"
            name="firstName"
            onChange={(event) => updateValue("firstName", event.target.value)}
            required
            value={values.firstName}
          />
          <p className="text-xs text-destructive" id="firstName-error">
            {fieldError(fieldErrors, "firstName")}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="lastName">
            Last name
          </label>
          <input
            aria-describedby="lastName-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="lastName"
            name="lastName"
            onChange={(event) => updateValue("lastName", event.target.value)}
            required
            value={values.lastName}
          />
          <p className="text-xs text-destructive" id="lastName-error">
            {fieldError(fieldErrors, "lastName")}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="email">
            Email address
            {isFieldRequired(requirements, "email") ? null : (
              <span className="ml-1 font-normal text-muted-foreground">
                (optional)
              </span>
            )}
          </label>
          <input
            aria-describedby="email-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="email"
            inputMode="email"
            name="email"
            onChange={(event) => updateValue("email", event.target.value)}
            required={isFieldRequired(requirements, "email")}
            type="email"
            value={values.email}
          />
          <p className="text-xs text-destructive" id="email-error">
            {fieldError(fieldErrors, "email")}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="phone">
            Phone number
            {isFieldRequired(requirements, "phone") ? null : (
              <span className="ml-1 font-normal text-muted-foreground">
                (optional)
              </span>
            )}
          </label>
          <input
            aria-describedby="phone-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="phone"
            inputMode="tel"
            name="phone"
            onChange={(event) => updateValue("phone", event.target.value)}
            required={isFieldRequired(requirements, "phone")}
            type="tel"
            value={values.phone}
          />
          <p className="text-xs text-destructive" id="phone-error">
            {fieldError(fieldErrors, "phone")}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="dateOfBirth">
            Date of birth
            {isFieldRequired(requirements, "date_of_birth") ? null : (
              <span className="ml-1 font-normal text-muted-foreground">
                (optional)
              </span>
            )}
          </label>
          <input
            aria-describedby="dateOfBirth-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="dateOfBirth"
            name="dateOfBirth"
            onChange={(event) => updateValue("dateOfBirth", event.target.value)}
            required={isFieldRequired(requirements, "date_of_birth")}
            type="date"
            value={values.dateOfBirth}
          />
          <p className="text-xs text-destructive" id="dateOfBirth-error">
            {fieldError(fieldErrors, "dateOfBirth")}
          </p>
        </div>
      </div>

      <section className="space-y-4 rounded-lg border p-4">
        <div>
          <h2 className="text-base font-semibold">Guardian information</h2>
          <p className="text-sm text-muted-foreground">
            Add the parent or guardian the school should contact about this
            application.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="guardianFirstName">
              Guardian first name
            </label>
            <input
              aria-describedby="guardianFirstName-error"
              className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              id="guardianFirstName"
              name="guardianFirstName"
              onChange={(event) =>
                updateValue("guardianFirstName", event.target.value)
              }
              required
              value={values.guardianFirstName}
            />
            <p
              className="text-xs text-destructive"
              id="guardianFirstName-error"
            >
              {fieldError(fieldErrors, "guardianFirstName")}
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="guardianLastName">
              Guardian last name
            </label>
            <input
              aria-describedby="guardianLastName-error"
              className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              id="guardianLastName"
              name="guardianLastName"
              onChange={(event) =>
                updateValue("guardianLastName", event.target.value)
              }
              required
              value={values.guardianLastName}
            />
            <p className="text-xs text-destructive" id="guardianLastName-error">
              {fieldError(fieldErrors, "guardianLastName")}
            </p>
          </div>

          <div className="space-y-2">
            <label
              className="text-sm font-medium"
              htmlFor="guardianRelationship"
            >
              Relationship to applicant
            </label>
            <input
              aria-describedby="guardianRelationship-error"
              className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              id="guardianRelationship"
              name="guardianRelationship"
              onChange={(event) =>
                updateValue("guardianRelationship", event.target.value)
              }
              placeholder="Mother, father, aunt, guardian"
              required
              value={values.guardianRelationship}
            />
            <p
              className="text-xs text-destructive"
              id="guardianRelationship-error"
            >
              {fieldError(fieldErrors, "guardianRelationship")}
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="guardianEmail">
              Guardian email
              <span className="ml-1 font-normal text-muted-foreground">
                (optional)
              </span>
            </label>
            <input
              aria-describedby="guardianEmail-error"
              className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              id="guardianEmail"
              inputMode="email"
              name="guardianEmail"
              onChange={(event) =>
                updateValue("guardianEmail", event.target.value)
              }
              type="email"
              value={values.guardianEmail}
            />
            <p className="text-xs text-destructive" id="guardianEmail-error">
              {fieldError(fieldErrors, "guardianEmail")}
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="guardianPhone">
              Guardian phone
              <span className="ml-1 font-normal text-muted-foreground">
                (optional)
              </span>
            </label>
            <input
              aria-describedby="guardianPhone-error"
              className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              id="guardianPhone"
              inputMode="tel"
              name="guardianPhone"
              onChange={(event) =>
                updateValue("guardianPhone", event.target.value)
              }
              type="tel"
              value={values.guardianPhone}
            />
            <p className="text-xs text-destructive" id="guardianPhone-error">
              {fieldError(fieldErrors, "guardianPhone")}
            </p>
          </div>
        </div>
      </section>

      {requirements
        .filter((requirement) => requirement.kind === "question")
        .map((requirement) => {
          const name = `answer_${requirement.id}`;
          return (
            <div className="space-y-2" key={requirement.id}>
              <label className="text-sm font-medium" htmlFor={name}>
                {requirement.label}
                {requirement.isRequired ? null : (
                  <span className="ml-1 font-normal text-muted-foreground">
                    (optional)
                  </span>
                )}
              </label>
              {requirement.helperText ? (
                <p
                  className="text-xs text-muted-foreground"
                  id={`${name}-description`}
                >
                  {requirement.helperText}
                </p>
              ) : null}
              <textarea
                aria-describedby={`${name}-error${requirement.helperText ? ` ${name}-description` : ""}`}
                className="min-h-24 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                id={name}
                name={name}
                onChange={(event) => updateValue(name, event.target.value)}
                required={requirement.isRequired}
                value={values[name] ?? ""}
              />
              <p className="text-xs text-destructive" id={`${name}-error`}>
                {fieldError(fieldErrors, name)}
              </p>
            </div>
          );
        })}

      {requirements
        .filter((requirement) => requirement.kind === "document")
        .map((requirement) => {
          const name = `document_${requirement.id}`;
          return (
            <div className="space-y-2" key={requirement.id}>
              <label className="text-sm font-medium" htmlFor={name}>
                {requirement.label}
                {requirement.isRequired ? null : (
                  <span className="ml-1 font-normal text-muted-foreground">
                    (optional)
                  </span>
                )}
              </label>
              {requirement.helperText ? (
                <p
                  className="text-xs text-muted-foreground"
                  id={`${name}-description`}
                >
                  {requirement.helperText}
                </p>
              ) : null}
              <input
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                aria-describedby={`${name}-error${requirement.helperText ? ` ${name}-description` : ""}`}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-colors file:mr-3 file:rounded-sm file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs focus-visible:ring-2 focus-visible:ring-ring"
                id={name}
                name={name}
                onChange={(event) =>
                  updateFile(name, event.target.files?.[0] ?? null)
                }
                required={requirement.isRequired}
                type="file"
              />
              <p className="text-xs text-destructive" id={`${name}-error`}>
                {fieldError(fieldErrors, name)}
              </p>
            </div>
          );
        })}

      {/* Honeypot - visually hidden from sighted users, skipped by screen
          reader tab order, ignored by real applicants. Copied verbatim from
          request-access-form.tsx's own mechanism. */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Website</label>
        <input
          autoComplete="off"
          id="website"
          name="website"
          onChange={(event) => updateValue("website", event.target.value)}
          tabIndex={-1}
          value={values.website}
        />
      </div>

      <Button
        className="w-full sm:w-auto"
        disabled={isSubmitting}
        style={accentColor ? { backgroundColor: accentColor } : undefined}
        type="submit"
      >
        {isSubmitting ? "Submitting" : "Submit application"}
      </Button>
    </form>
  );
}
