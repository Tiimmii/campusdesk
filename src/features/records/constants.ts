export const STUDENT_STATUS_VALUES = [
  "active",
  "inactive",
  "graduated",
  "withdrawn",
  "archived",
] as const;

export type StudentStatus = (typeof STUDENT_STATUS_VALUES)[number];

export const NON_ARCHIVED_STUDENT_STATUS_VALUES = STUDENT_STATUS_VALUES.filter(
  (value) => value !== "archived",
) as Exclude<StudentStatus, "archived">[];

export const STUDENT_STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "graduated", label: "Graduated" },
  { value: "withdrawn", label: "Withdrawn" },
  { value: "archived", label: "Archived" },
];

export function studentStatusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

// Not DB-enforced (existing data predates this list and the column has no
// CHECK constraint) - this closes the UI/import surface to a fixed set of
// choices without a migration that could reject legacy free-text values.
export const GENDER_OPTIONS = ["Male", "Female"] as const;
