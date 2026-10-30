"use client";

import { FormEvent, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  PUBLIC_MODULE_OPTIONS,
  SCHOOL_TYPE_OPTIONS,
  type RequestAccessResponse,
} from "@/features/access-requests/schemas";

type FormDataState = {
  schoolName: string;
  contactPerson: string;
  email: string;
  phone: string;
  schoolType: string;
  estimatedStudentCount: string;
  modulesOfInterest: string[];
  website: string;
};

const initialFormData: FormDataState = {
  schoolName: "",
  contactPerson: "",
  email: "",
  phone: "",
  schoolType: "",
  estimatedStudentCount: "",
  modulesOfInterest: [],
  website: "",
};

function fieldError(
  fieldErrors: Record<string, string[]> | undefined,
  name: string,
) {
  return fieldErrors?.[name]?.[0];
}

export function RequestAccessForm() {
  const [formData, setFormData] = useState<FormDataState>(initialFormData);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, string[]> | undefined
  >();
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const hasErrors = Boolean(
    summaryError || (fieldErrors && Object.keys(fieldErrors).length > 0),
  );
  const selectedModuleCount = useMemo(
    () => formData.modulesOfInterest.length,
    [formData.modulesOfInterest.length],
  );

  function updateField(name: keyof FormDataState, value: string) {
    setFormData((current) => ({
      ...current,
      [name]: value,
    }));
  }

  function toggleModule(value: string) {
    setFormData((current) => {
      const exists = current.modulesOfInterest.includes(value);
      return {
        ...current,
        modulesOfInterest: exists
          ? current.modulesOfInterest.filter(
              (moduleValue) => moduleValue !== value,
            )
          : [...current.modulesOfInterest, value],
      };
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setFieldErrors(undefined);
    setSummaryError(null);
    setSuccessMessage(null);

    try {
      const response = await fetch("/api/request-access", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...formData,
          estimatedStudentCount: formData.estimatedStudentCount,
        }),
      });
      const result = (await response.json()) as RequestAccessResponse;

      if (!result.ok) {
        setFieldErrors(result.error.fieldErrors);
        setSummaryError(result.error.message);
        return;
      }

      setSuccessMessage(
        "We received your request. The Platform team will review it and follow up.",
      );
    } catch {
      setSummaryError(
        "We could not accept this request right now. Please try again later.",
      );
    } finally {
      setIsSubmitting(false);
    }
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

      {successMessage ? (
        <div
          className="rounded-lg border border-[#15803D]/30 bg-[#15803D]/10 p-4 text-sm text-[#15803D] dark:text-[#86EFAC]"
          role="status"
        >
          {successMessage}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="schoolName">
            School name
          </label>
          <input
            aria-describedby="schoolName-description schoolName-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="schoolName"
            name="schoolName"
            onChange={(event) => updateField("schoolName", event.target.value)}
            value={formData.schoolName}
          />
          <p
            className="text-xs text-muted-foreground"
            id="schoolName-description"
          >
            Use the school or institution name.
          </p>
          <p className="text-xs text-destructive" id="schoolName-error">
            {fieldError(fieldErrors, "schoolName")}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="contactPerson">
            Contact person
          </label>
          <input
            aria-describedby="contactPerson-description contactPerson-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="contactPerson"
            name="contactPerson"
            onChange={(event) =>
              updateField("contactPerson", event.target.value)
            }
            value={formData.contactPerson}
          />
          <p
            className="text-xs text-muted-foreground"
            id="contactPerson-description"
          >
            Enter the person Platform should contact.
          </p>
          <p className="text-xs text-destructive" id="contactPerson-error">
            {fieldError(fieldErrors, "contactPerson")}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="email">
            Email
          </label>
          <input
            aria-describedby="email-description email-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="email"
            name="email"
            onChange={(event) => updateField("email", event.target.value)}
            type="email"
            value={formData.email}
          />
          <p className="text-xs text-muted-foreground" id="email-description">
            Use a work email for follow-up.
          </p>
          <p className="text-xs text-destructive" id="email-error">
            {fieldError(fieldErrors, "email")}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="phone">
            Phone
          </label>
          <input
            aria-describedby="phone-description phone-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="phone"
            name="phone"
            onChange={(event) => updateField("phone", event.target.value)}
            type="tel"
            value={formData.phone}
          />
          <p className="text-xs text-muted-foreground" id="phone-description">
            Optional, but useful for scheduling a conversation.
          </p>
          <p className="text-xs text-destructive" id="phone-error">
            {fieldError(fieldErrors, "phone")}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="schoolType">
            School type
          </label>
          <select
            aria-describedby="schoolType-description schoolType-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="schoolType"
            name="schoolType"
            onChange={(event) => updateField("schoolType", event.target.value)}
            value={formData.schoolType}
          >
            <option value="">Choose school type</option>
            {SCHOOL_TYPE_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <p
            className="text-xs text-muted-foreground"
            id="schoolType-description"
          >
            Choose the closest operating model.
          </p>
          <p className="text-xs text-destructive" id="schoolType-error">
            {fieldError(fieldErrors, "schoolType")}
          </p>
        </div>

        <div className="space-y-2">
          <label
            className="text-sm font-medium"
            htmlFor="estimatedStudentCount"
          >
            Estimated student count
          </label>
          <input
            aria-describedby="estimatedStudentCount-description estimatedStudentCount-error"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            id="estimatedStudentCount"
            min="1"
            name="estimatedStudentCount"
            onChange={(event) =>
              updateField("estimatedStudentCount", event.target.value)
            }
            type="number"
            value={formData.estimatedStudentCount}
          />
          <p
            className="text-xs text-muted-foreground"
            id="estimatedStudentCount-description"
          >
            A rough estimate is enough.
          </p>
          <p
            className="text-xs text-destructive"
            id="estimatedStudentCount-error"
          >
            {fieldError(fieldErrors, "estimatedStudentCount")}
          </p>
        </div>
      </div>

      <fieldset
        aria-describedby="modulesOfInterest-description modulesOfInterest-error"
        className="space-y-3 rounded-lg border p-4"
      >
        <legend className="px-1 text-sm font-medium">
          Modules of interest
        </legend>
        <p
          className="text-xs text-muted-foreground"
          id="modulesOfInterest-description"
        >
          Choose one or more areas you want to discuss.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {PUBLIC_MODULE_OPTIONS.map((option) => (
            <label
              className="flex min-h-12 items-center gap-3 rounded-md border bg-background px-3 py-2 text-sm"
              key={option.value}
            >
              <input
                checked={formData.modulesOfInterest.includes(option.value)}
                name="modulesOfInterest"
                onChange={() => toggleModule(option.value)}
                type="checkbox"
                value={option.value}
              />
              {option.label}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {selectedModuleCount} selected
        </p>
        <p className="text-xs text-destructive" id="modulesOfInterest-error">
          {fieldError(fieldErrors, "modulesOfInterest")}
        </p>
      </fieldset>

      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Website</label>
        <input
          autoComplete="off"
          id="website"
          name="website"
          onChange={(event) => updateField("website", event.target.value)}
          tabIndex={-1}
          value={formData.website}
        />
      </div>

      <Button
        className="w-full bg-[#115E59] text-white hover:bg-[#0F4F4B] sm:w-auto"
        disabled={isSubmitting}
        type="submit"
      >
        {isSubmitting ? "Submitting request..." : "Submit request"}
      </Button>
    </form>
  );
}
