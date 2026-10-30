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

// Live feedback (2026-08-26): "In the Broadcast section could you include
// filters for applicants based on status and decision so a user could
// automatically filter all accepted/declined and other status ... applicants
// or applicants and others so on." A status filter (inquiry/applied/
// under_review/accepted/waitlisted/rejected - reusing the existing
// prospect-constants.ts catalog, not a reinvented one) now applies to both
// the "Prospects" and "Applicants" broadcast categories.

const recipientPicker = read(
  "src/features/broadcasts/components/recipient-picker.tsx",
);
const recipientCandidates = read(
  "src/features/broadcasts/recipient-candidates.ts",
);

assert(
  recipientPicker.includes("NON_ARCHIVED_PROSPECT_STATUS_VALUES") &&
    recipientPicker.includes("prospectStatusLabel") &&
    recipientPicker.includes('"@/features/records/prospect-constants"'),
  "the status filter reuses the existing prospect-constants.ts catalog, not a reinvented status list",
);

assert(
  recipientPicker.includes(
    'category === "prospect" || category === "applicant"',
  ) && recipientPicker.includes("setProspectStatus"),
  "the status filter dropdown is shown for both the Prospects and Applicants categories",
);

assert(
  recipientPicker.includes("status: prospectStatus"),
  "the selected status is actually threaded into the candidate fetch, not just displayed",
);

// The original exclusion (rejected/converted/archived, all three) would
// have silently produced zero rows whenever a user filtered to
// status='rejected' - a direct contradiction of this exact feature
// request. "converted" and "archived" remain excluded (a converted
// prospect is now a real enrolled student, reachable via "Students"
// instead; an archived application is explicitly inactive) - matched
// against the live assignment itself, not a substring that could also
// match an explanatory code comment referencing the old value.
assert(
  /const PROSPECT_UNREACHABLE_STATUSES = \["converted", "archived"\];/.test(
    recipientCandidates,
  ),
  "'rejected' is no longer blanket-excluded from broadcast reachability - the whole point of this filter is letting a user target declined applicants",
);

console.log("Broadcast prospect/applicant status filter verified.");
