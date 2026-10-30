import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Live feedback (2026-08-26): "i cant still see prospect that just applied
// to the school on email broadcast. you can add a new category like
// applicants so they can be there". A fresh public-admissions applicant
// (route='/api/public-admissions', eligibility_status='pending') is
// deliberately excluded from the "Prospects" broadcast category (see
// RECORDS_PROSPECT_VISIBILITY_FILTER's own comment - Records>Prospects
// stays a curated workspace, not a raw admissions queue). This suite
// guards the new, separate "Applicants" category that surfaces exactly
// that excluded set for broadcasts only.

const prospectListQuery = read("src/features/records/prospect-list-query.ts");
const audienceLabels = read("src/features/broadcasts/audience-labels.ts");
const recipientCandidates = read(
  "src/features/broadcasts/recipient-candidates.ts",
);
const recipientPicker = read(
  "src/features/broadcasts/components/recipient-picker.tsx",
);

assert(
  prospectListQuery.includes(
    "export async function fetchApplicantProspectList",
  ) &&
    prospectListQuery.includes(
      '.eq("source_metadata->>route", PUBLIC_ADMISSIONS_ROUTE)',
    ) &&
    prospectListQuery.includes('.eq("eligibility_status", "pending")'),
  "fetchApplicantProspectList selects fresh public-admissions applicants still pending eligibility review - the exact inverse of RECORDS_PROSPECT_VISIBILITY_FILTER",
);

assert(
  audienceLabels.includes('"applicant"') &&
    audienceLabels.includes('applicant: "Applicants"'),
  "AudienceCategory includes 'applicant' with an 'Applicants' label, distinct from 'Prospects'",
);

assert(
  recipientCandidates.includes(
    "export async function fetchApplicantCandidates",
  ) &&
    recipientCandidates.includes("fetchApplicantProspectList") &&
    /fetchApplicantCandidates[\s\S]{0,700}recipientType:\s*"prospect"/.test(
      recipientCandidates,
    ),
  "fetchApplicantCandidates wraps fetchApplicantProspectList and maps rows with recipientType 'prospect' (same id space as the Prospects category, so queue_broadcast's existing prospect validation needs no changes)",
);

assert(
  recipientPicker.includes("fetchApplicantCandidates") &&
    recipientPicker.includes('category === "applicant"'),
  "the recipient picker's category fetch branch routes 'applicant' to fetchApplicantCandidates",
);

console.log("Broadcast Applicants category verified.");
