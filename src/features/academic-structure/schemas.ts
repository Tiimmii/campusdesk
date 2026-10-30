import { z } from "zod";

import { SESSION_TERM_STATUS_VALUES } from "@/features/academic-structure/constants";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

const nameField = z
  .string()
  .trim()
  .min(2, "Enter a name with at least 2 characters.")
  .max(120, "Keep the name under 120 characters.");

const optionalDateField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.iso.date("Use a valid date (YYYY-MM-DD).").optional(),
  )
  .transform((value) => value ?? null);

const NON_ARCHIVED_SESSION_TERM_STATUS_VALUES =
  SESSION_TERM_STATUS_VALUES.filter((value) => value !== "archived") as Exclude<
    (typeof SESSION_TERM_STATUS_VALUES)[number],
    "archived"
  >[];

export const academicSessionCreateSchema = z
  .object({
    ...tenantFields,
    name: nameField,
    startDate: optionalDateField,
    endDate: optionalDateField,
  })
  .strict();

export const academicSessionUpdateSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid session."),
    name: nameField,
    startDate: optionalDateField,
    endDate: optionalDateField,
    status: z.enum(NON_ARCHIVED_SESSION_TERM_STATUS_VALUES, {
      message: "Choose a supported session status.",
    }),
  })
  .strict();

export const academicTermCreateSchema = z
  .object({
    ...tenantFields,
    sessionId: z.uuid("Choose a valid session."),
    name: nameField,
    sequence: z.coerce
      .number()
      .int("Sequence must be a whole number.")
      .min(1, "Sequence must be at least 1.")
      .max(20, "Sequence must be 20 or less."),
    startDate: optionalDateField,
    endDate: optionalDateField,
  })
  .strict();

export const academicTermUpdateSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid term."),
    sessionId: z.uuid("Choose a valid session."),
    name: nameField,
    sequence: z.coerce
      .number()
      .int("Sequence must be a whole number.")
      .min(1, "Sequence must be at least 1.")
      .max(20, "Sequence must be 20 or less."),
    startDate: optionalDateField,
    endDate: optionalDateField,
    status: z.enum(NON_ARCHIVED_SESSION_TERM_STATUS_VALUES, {
      message: "Choose a supported term status.",
    }),
  })
  .strict();

export const academicLevelCreateSchema = z
  .object({
    ...tenantFields,
    name: nameField,
    categoryId: z
      .preprocess(
        (value) =>
          typeof value === "string" && value.trim() === "" ? undefined : value,
        z.uuid("Choose a valid category.").optional(),
      )
      .transform((value) => value ?? null),
    sequence: z.coerce
      .number()
      .int("Sequence must be a whole number.")
      .min(0, "Sequence must be 0 or greater.")
      .max(200, "Sequence must be 200 or less."),
  })
  .strict();

export const academicLevelUpdateSchema = academicLevelCreateSchema.extend({
  id: z.uuid("Choose a valid level."),
});

export const levelCategoryCreateSchema = z
  .object({
    ...tenantFields,
    name: nameField,
  })
  .strict();

export const departmentCreateSchema = z
  .object({
    ...tenantFields,
    name: nameField,
  })
  .strict();

export const departmentUpdateSchema = departmentCreateSchema.extend({
  id: z.uuid("Choose a valid department."),
});

export const subjectCreateSchema = z
  .object({
    ...tenantFields,
    name: nameField,
    departmentId: z
      .preprocess(
        (value) =>
          typeof value === "string" && value.trim() === "" ? undefined : value,
        z.uuid("Choose a valid department.").optional(),
      )
      .transform((value) => value ?? null),
  })
  .strict();

export const subjectUpdateSchema = subjectCreateSchema.extend({
  id: z.uuid("Choose a valid subject."),
});

export const academicStructureArchiveSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid record."),
  })
  .strict();

// Story 3.6 (student-subject enrollment) - Task 3, Subtask 3.2.
export const enrollStudentInSubjectSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    subjectId: z.uuid("Choose a valid subject."),
  })
  .strict();

export const unenrollStudentFromSubjectSchema = enrollStudentInSubjectSchema;

export const listSubjectEnrollmentCandidatesSchema = z
  .object({
    ...tenantFields,
    subjectId: z.uuid("Choose a valid subject."),
    search: z.string().trim().max(200, "Keep the search under 200 characters."),
  })
  .strict();

export const listSubjectEnrolledStudentsSchema = z
  .object({
    ...tenantFields,
    subjectId: z.uuid("Choose a valid subject."),
  })
  .strict();

export type AcademicSessionCreateInput = z.infer<
  typeof academicSessionCreateSchema
>;
export type AcademicSessionUpdateInput = z.infer<
  typeof academicSessionUpdateSchema
>;
export type AcademicTermCreateInput = z.infer<typeof academicTermCreateSchema>;
export type AcademicTermUpdateInput = z.infer<typeof academicTermUpdateSchema>;
export type AcademicLevelCreateInput = z.infer<
  typeof academicLevelCreateSchema
>;
export type AcademicLevelUpdateInput = z.infer<
  typeof academicLevelUpdateSchema
>;
export type LevelCategoryCreateInput = z.infer<
  typeof levelCategoryCreateSchema
>;
export type DepartmentCreateInput = z.infer<typeof departmentCreateSchema>;
export type DepartmentUpdateInput = z.infer<typeof departmentUpdateSchema>;
export type SubjectCreateInput = z.infer<typeof subjectCreateSchema>;
export type SubjectUpdateInput = z.infer<typeof subjectUpdateSchema>;
export type AcademicStructureArchiveInput = z.infer<
  typeof academicStructureArchiveSchema
>;
