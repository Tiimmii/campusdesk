export type AudienceCategory =
  | "staff"
  | "student"
  | "parent"
  | "prospect"
  | "applicant";

export const CATEGORY_LABELS: Record<AudienceCategory, string> = {
  staff: "Staff",
  student: "Students",
  parent: "Parents",
  prospect: "Prospects",
  // Live feedback (2026-08-26): a distinct category from "Prospects" -
  // fresh public-admissions applicants who haven't passed eligibility
  // review yet, and are deliberately excluded from the Prospects category
  // (see prospect-list-query.ts's own RECORDS_PROSPECT_VISIBILITY_FILTER
  // comment) so Records>Prospects stays a curated workspace, not a raw
  // admissions queue.
  applicant: "Applicants",
};

export function recipientKey(row: {
  recipientType: string;
  recipientId: string;
}) {
  return `${row.recipientType}:${row.recipientId}`;
}
