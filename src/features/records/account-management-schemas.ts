import { z } from "zod";

// Deliberately duplicated from schemas.ts/staff-schemas.ts rather than
// imported - matches this codebase's established per-file tenantFields
// convention (every domain schema file defines its own copy).
const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// No strength-composition rules (uppercase/symbol requirements) - Supabase
// Auth's own minimum already applies server-side. A plain length floor is
// enough friction for an admin-set/generated password meant to be relayed
// once and (ideally) replaced by the account holder afterward.
const passwordField = z
  .string()
  .min(8, "Password must be at least 8 characters.")
  .max(72, "Password must be under 72 characters.");

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address."));

// Separate schemas per entity type (student vs staff), never a single
// generalized pair - mirrors this codebase's repeatedly-documented
// "don't generalize across entity types" precedent (has_assessment_scope
// vs has_question_bank_scope, has_student_scope). No confirmation-literal
// field on the revoke schemas - the records domain's own closest
// precedent (removeUnattachedStaffMembershipSchema) has none either;
// friction is provided client-side by CriticalActionDialog's
// confirmationPhrase, not a server-side literal check.

export const resetStudentAccountPasswordSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    password: passwordField,
  })
  .strict();

export const changeStudentAccountEmailSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    email: emailField,
  })
  .strict();

export const revokeStudentAccountAccessSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
  })
  .strict();

export const restoreStudentAccountAccessSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
  })
  .strict();

// User-reported gap: students with an account had no "Resend invitation"
// option the way staff already do. email/displayName are re-submitted
// (not re-read server-side from the student row) matching
// inviteStaffMemberSchema's own precedent - the confirm dialog already
// shows them, so round-tripping avoids a second read.
export const resendStudentAccountInvitationSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    email: emailField,
    displayName: z.string().trim().min(1, "Enter a display name."),
  })
  .strict();

// 000075 - student-only (staff always require an account; removal is
// gated server-side to tenants whose student_account_requirement is
// 'optional'). No confirmation-literal field, same reasoning as revoke.
export const removeStudentAccountSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
  })
  .strict();

// Guardian schemas mirror the student ones exactly, keyed by guardianId.
// See guardian-account-policy.ts's own header for why guardians have no
// removeGuardianAccountSchema restriction beyond the RPC's own
// parent_account_requirement === 'optional' gate (identical to students').

// Deliberately no password field - see resetGuardianAccountPassword's own
// comment for why this went self-service (a reset LINK, not an
// admin-chosen password) while resetStudentAccountPassword did not.
export const resetGuardianAccountPasswordSchema = z
  .object({
    ...tenantFields,
    guardianId: z.uuid("Choose a valid guardian."),
  })
  .strict();

export const changeGuardianAccountEmailSchema = z
  .object({
    ...tenantFields,
    guardianId: z.uuid("Choose a valid guardian."),
    email: emailField,
  })
  .strict();

export const revokeGuardianAccountAccessSchema = z
  .object({
    ...tenantFields,
    guardianId: z.uuid("Choose a valid guardian."),
  })
  .strict();

export const restoreGuardianAccountAccessSchema = z
  .object({
    ...tenantFields,
    guardianId: z.uuid("Choose a valid guardian."),
  })
  .strict();

export const resendGuardianAccountInvitationSchema = z
  .object({
    ...tenantFields,
    guardianId: z.uuid("Choose a valid guardian."),
    email: emailField,
    displayName: z.string().trim().min(1, "Enter a display name."),
  })
  .strict();

export const removeGuardianAccountSchema = z
  .object({
    ...tenantFields,
    guardianId: z.uuid("Choose a valid guardian."),
  })
  .strict();

// Deliberately no password field - same self-service reasoning as
// resetGuardianAccountPasswordSchema above.
export const resetStaffAccountPasswordSchema = z
  .object({
    ...tenantFields,
    membershipId: z.uuid("Choose a valid membership."),
  })
  .strict();

export const changeStaffAccountEmailSchema = z
  .object({
    ...tenantFields,
    membershipId: z.uuid("Choose a valid membership."),
    email: emailField,
  })
  .strict();

export const revokeStaffAccountAccessSchema = z
  .object({
    ...tenantFields,
    membershipId: z.uuid("Choose a valid membership."),
  })
  .strict();

export const restoreStaffAccountAccessSchema = z
  .object({
    ...tenantFields,
    membershipId: z.uuid("Choose a valid membership."),
  })
  .strict();
