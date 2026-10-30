export const ADMISSIONS_REQUIREMENT_KIND_VALUES = [
  "field",
  "document",
  "question",
] as const;

export type AdmissionsRequirementKind =
  (typeof ADMISSIONS_REQUIREMENT_KIND_VALUES)[number];

// The only Prospect intake fields that are optional-by-default and can be
// toggled to required - firstName/lastName stay always-required (mirrors
// prospects.first_name/last_name's own not-null columns) and are never
// represented as a row here.
export const ADMISSIONS_REQUIREMENT_FIELD_KEY_VALUES = [
  "email",
  "phone",
  "date_of_birth",
] as const;

export type AdmissionsRequirementFieldKey =
  (typeof ADMISSIONS_REQUIREMENT_FIELD_KEY_VALUES)[number];

// Mirrors the server-side lookup in create_admissions_requirement_row - kept
// here only for client-side display (e.g. the "add requirement" field-key
// picker); the RPC never trusts a client-supplied label for kind="field".
export const ADMISSIONS_REQUIREMENT_FIELD_KEY_LABELS: Record<
  AdmissionsRequirementFieldKey,
  string
> = {
  email: "Email address",
  phone: "Phone number",
  date_of_birth: "Date of birth",
};

export const ADMISSIONS_REQUIREMENT_KIND_LABELS: Record<
  AdmissionsRequirementKind,
  string
> = {
  field: "Field",
  document: "Document",
  question: "Question",
};
