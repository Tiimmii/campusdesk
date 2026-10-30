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

// Live feedback: the 15-minute/24-hour retry-cooldown windows on
// claim_*_invitation_attempt made testing painful and were removed
// entirely (000131) - Supabase Auth's own max_frequency (1 minute between
// emails to the same address, supabase/config.toml [auth.email]) already
// provides a hard floor against rapid re-sends at the infrastructure
// level. Retry is now blocked ONLY once the invitation has actually been
// accepted - confirmed live against user@example.test, whose
// resend kept failing for a reason unrelated to the cooldown (a
// disposable-inbox link-prefetch issue, not delivery), which is what
// prompted removing the cooldown rather than debugging around it further.

const migration = read(
  "supabase/migrations/000131_remove_invitation_retry_cooldown.sql",
);

for (const fn of [
  "claim_student_invitation_attempt",
  "claim_staff_invitation_attempt",
  "claim_guardian_invitation_attempt",
  "claim_platform_invitation_attempt",
]) {
  assert(
    (
      migration.match(
        new RegExp(`create or replace function public\\.${fn}\\(`, "g"),
      ) ?? []
    ).length === 1,
    `${fn} must be defined exactly once in this migration (a second definition with a different arg count creates a new overload, not a replacement)`,
  );
}

assert(
  !migration.includes("interval '24 hours'") &&
    !migration.includes("interval '15 minutes'"),
  "the cooldown windows must be fully removed, not just widened",
);
assert(
  (
    migration.match(/if v_membership\.invitation_status = 'accepted' then/g) ??
    []
  ).length === 4,
  "all four claim functions must block retry only when invitation_status = 'accepted' - every other status (not_sent/pending/failed/expired) is immediately retryable",
);

// --- Error messages no longer describe a cooldown that doesn't exist -----

for (const [file, errorCode] of [
  [
    "src/features/records/student-invitation-service.ts",
    "STUDENT_INVITATION_NOT_RETRYABLE",
  ],
  [
    "src/features/records/staff-invitation-service.ts",
    "STAFF_INVITATION_NOT_RETRYABLE",
  ],
  [
    "src/features/records/guardian-invitation-service.ts",
    "GUARDIAN_INVITATION_NOT_RETRYABLE",
  ],
  [
    "src/features/platform-team/platform-invitation-service.ts",
    "PLATFORM_INVITATION_NOT_RETRYABLE",
  ],
]) {
  const source = read(file);
  assert(source.includes(errorCode), `${file} must still handle ${errorCode}`);
  assert(
    !source.includes("cooldown") && !source.includes("Check back later"),
    `${file} must not describe a cooldown that no longer exists`,
  );
  assert(
    source.includes("already been accepted"),
    `${file}'s NOT_RETRYABLE message must accurately describe the only remaining block: the invitation was already accepted`,
  );
}

console.log("Invitation retry: no cooldown verified.");
