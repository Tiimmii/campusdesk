import { z } from "zod";

import type { PublicAdmissionsRequirement } from "@/features/admissions/public-portal-queries";

// Must match the admissions-documents Storage bucket's own file_size_limit
// (5242880 bytes, supabase/migrations/000037_admissions_public_portal.sql) -
// validating here lets an oversized file fail as a specific field error
// before the prospect row is ever created, instead of a late, generic
// SUBMISSION_FAILED from the Storage upload call.
export const MAX_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024;

// Answers can hold free text or a Storage object path (~100 chars) - one
// shared ceiling comfortably covers both, and is also enforced at the DB
// level (supabase/migrations/000038_admissions_public_portal_value_guards.sql).
export const MAX_ANSWER_LENGTH = 5000;

const nameField = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(200, "Keep the name under 200 characters.");

const relationshipField = z
  .string()
  .trim()
  .min(1, "Describe the relationship to the applicant.")
  .max(60, "Keep the relationship under 60 characters.");

// The three optional Prospect fields (email/phone/date_of_birth) are always
// rendered and always optional by default - a tenant's admissions_requirements
// 'field'-kind row only ever exists to toggle one of them to required. Absence
// of a row means "optional, not hidden" (prospects.email/phone/date_of_birth
// stay nullable regardless), matching how the same three fields already
// behave on the authenticated Staff/Student create forms elsewhere in this
// app - a school can always choose to note an applicant's phone number even
// if it isn't a hard requirement.
function optionalOrRequired(isRequired: boolean, base: z.ZodTypeAny) {
  // A blank/missing value already fails `base`'s own validation (email/date
  // formats reject "") with Zod's own reasonably clear default message, so
  // the required case just uses `base` directly - no `.min()` call needed
  // (not every schema type used here, e.g. z.iso.date(), has one).
  if (isRequired) {
    return base;
  }
  return z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    base.optional(),
  );
}

// Zod cannot validate a static shape here - which fields are required, and
// which question/document rows even exist, varies per tenant (AC1's "tenant
// admissions configuration"). This builds a fresh schema per request from
// the same requirements list the form was rendered from.
export function buildPublicAdmissionsSubmissionSchema(
  requirements: PublicAdmissionsRequirement[],
) {
  const fieldRequirement = (fieldKey: "email" | "phone" | "date_of_birth") =>
    requirements.find((r) => r.kind === "field" && r.fieldKey === fieldKey);

  const emailRequirement = fieldRequirement("email");
  const phoneRequirement = fieldRequirement("phone");
  const dobRequirement = fieldRequirement("date_of_birth");

  const shape: Record<string, z.ZodTypeAny> = {
    firstName: nameField,
    lastName: nameField,
    email: optionalOrRequired(
      Boolean(emailRequirement?.isRequired),
      z.string().trim().toLowerCase().email("Enter a valid email address."),
    ),
    phone: optionalOrRequired(
      Boolean(phoneRequirement?.isRequired),
      z
        .string()
        .trim()
        .regex(/^[+()\d\s.-]{7,24}$/, "Enter a valid phone number."),
    ),
    dateOfBirth: optionalOrRequired(
      Boolean(dobRequirement?.isRequired),
      z.iso.date("Use a valid date (YYYY-MM-DD)."),
    ),
    guardianFirstName: nameField,
    guardianLastName: nameField,
    guardianRelationship: relationshipField,
    guardianEmail: optionalOrRequired(
      false,
      z.string().trim().toLowerCase().email("Enter a valid email address."),
    ),
    guardianPhone: optionalOrRequired(
      false,
      z
        .string()
        .trim()
        .regex(/^[+()\d\s.-]{7,24}$/, "Enter a valid phone number."),
    ),
    // Honeypot - a legitimate applicant never fills this in. Copied verbatim
    // from access-requests' own mechanism.
    website: z.string().trim().optional().default(""),
  };

  for (const requirement of requirements) {
    if (requirement.kind === "question") {
      const key = `answer_${requirement.id}`;
      const answerField = z
        .string()
        .trim()
        .max(MAX_ANSWER_LENGTH, "This answer is too long.");
      shape[key] = requirement.isRequired
        ? answerField.min(1, "This question requires an answer.")
        : z.preprocess(
            (value) =>
              typeof value === "string" && value.trim() === ""
                ? undefined
                : value,
            answerField.optional(),
          );
    }

    if (requirement.kind === "document") {
      const key = `document_${requirement.id}`;
      const fileSchema = z
        .instanceof(File, { error: "Upload a file." })
        .refine(
          (file) => file.size <= MAX_DOCUMENT_SIZE_BYTES,
          "This file is too large (5MB limit).",
        );
      shape[key] = requirement.isRequired
        ? fileSchema.refine((file) => file.size > 0, "Upload a file.")
        : z
            .instanceof(File)
            .refine(
              (file) => file.size <= MAX_DOCUMENT_SIZE_BYTES,
              "This file is too large (5MB limit).",
            )
            .optional()
            .refine(
              (file) => !file || file.size > 0,
              "Upload a valid file or leave this blank.",
            );
    }
  }

  return z.object(shape).strict();
}

export type PublicAdmissionsSubmissionSchema = ReturnType<
  typeof buildPublicAdmissionsSubmissionSchema
>;
