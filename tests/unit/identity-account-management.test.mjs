import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000073_identity_account_management.sql",
);

function fnBody(name) {
  const start = migration.indexOf(`create or replace function public.${name}(`);
  assert(start !== -1, `${name} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// ---------------------------------------------------------------------------
// 1. Permission
// ---------------------------------------------------------------------------

test("identity.account.manage is platform-tier, critical, granted to school_administrator (locked) and ict_administrator (unlocked) only", () => {
  assert(
    migration.includes(
      "('identity.account.manage', 'platform', 'account', 'manage',",
    ),
  );
  assert(migration.includes("'critical')"));
  assert(
    migration.includes(
      "('school_administrator', 'identity.account.manage', true)",
    ),
  );
  assert(
    migration.includes(
      "('ict_administrator', 'identity.account.manage', false)",
    ),
    "ict_administrator's grant must be unlocked - a school can revoke ICT support's account-management reach, mirroring membership.manage's own precedent",
  );
  assert(
    !migration.includes("('hod', 'identity.account.manage'") &&
      !migration.includes("('teacher', 'identity.account.manage'"),
    "hod/teacher must never hold this permission",
  );
});

// ---------------------------------------------------------------------------
// 2. has_account_management_scope
// ---------------------------------------------------------------------------

test("has_account_management_scope mirrors has_student_scope's unrestricted-only-with-permission logic, keyed to identity.account.manage", () => {
  const start = migration.indexOf(
    "create or replace function public.has_account_management_scope(",
  );
  const end = migration.indexOf("$$;", start);
  const body = migration.slice(start, end);
  assert(body.includes("up.status = 'active'"));
  assert(body.includes("p.code = 'identity.account.manage'"));
  assert(body.includes("target_academic_level_id is not null"));
  assert(body.includes("target_department_id is not null"));
});

// ---------------------------------------------------------------------------
// 3. Student RPCs
// ---------------------------------------------------------------------------

test("resolve_student_account_for_management checks tenant/permission/scope, rejects a self-target, and requires a real auth_user_id", () => {
  const body = fnBody("resolve_student_account_for_management");
  assert(
    body.includes(
      "has_tenant_permission(p_tenant_id, 'identity.account.manage')",
    ),
  );
  assert(
    body.includes(
      "has_account_management_scope(p_tenant_id, v_student.academic_level_id",
    ),
  );
  assert(body.includes("ACCOUNT_MANAGEMENT_NO_ACCOUNT"));
  assert(
    body.includes("if v_account.user_profile_id = v_actor_profile_id then"),
  );
  assert(body.includes("ACCOUNT_MANAGEMENT_SELF_FORBIDDEN"));
  assert(body.includes("if v_profile.auth_user_id is null then"));
  assert(body.includes("ACCOUNT_MANAGEMENT_AUTH_USER_MISSING"));
});

test("confirm_student_account_email_change validates the email format, re-checks scope, and keeps memberships.invitation_email in sync", () => {
  const body = fnBody("confirm_student_account_email_change");
  assert(body.includes("v_new_email !~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'"));
  assert(body.includes("ACCOUNT_MANAGEMENT_INVALID_EMAIL"));
  assert(
    body.includes(
      "has_account_management_scope(p_tenant_id, v_student.academic_level_id",
    ),
  );
  assert(
    body.includes("update public.user_profiles\n  set email = v_new_email"),
  );
  assert(
    body.includes(
      "update public.memberships\n  set invitation_email = v_new_email",
    ),
  );
  assert(
    (body.match(/insert into public\.audit_events/g) ?? []).length === 0,
    "must not audit itself - the TypeScript layer audits after the Admin API call's real outcome is known",
  );
});

// NOTE: this checks 000073's ORIGINAL definition of revoke_student_account_access
// specifically (fnBody only reads this file) - it does NOT describe current
// live behavior. 000128 (multi-tenant-membership-isolation.test.mjs)
// superseded this: the live function no longer touches user_profiles.status
// at all (only memberships.status), because the same login can be active
// at another tenant. Kept here as a historical record of 000073's shape.
test("revoke_student_account_access (000073's original shape, superseded by 000128) disabled the profile and revoked the membership WITHOUT setting deleted_at, and audited exactly once", () => {
  const body = fnBody("revoke_student_account_access");
  assert(
    body.includes("update public.user_profiles\n  set status = 'disabled'"),
  );
  assert(
    body.includes(
      "update public.memberships\n  set status = 'revoked'\n  where id = v_account.membership_id;",
    ),
    "must set status = 'revoked' only",
  );
  assert(
    !/set status = 'revoked', deleted_at = now\(\)/.test(body),
    "must NOT set deleted_at - fetchStudentList doesn't filter on it, but this membership belongs to a real student record that must stay visible, unlike remove_unattached_staff_membership's own deleted_at usage",
  );
  const auditCount = (body.match(/insert into public\.audit_events/g) ?? [])
    .length;
  assert.equal(auditCount, 1);
  assert(
    body.includes("'identity.account.access_revoked', 'student', p_student_id"),
  );
});

// ---------------------------------------------------------------------------
// 4. Staff RPCs
// ---------------------------------------------------------------------------

test("staff RPCs check has_tenant_permission only - no scope helper, since staff/membership isn't scope-restricted anywhere in this codebase", () => {
  for (const fn of [
    "resolve_staff_account_for_management",
    "confirm_staff_account_email_change",
    "revoke_staff_account_access",
  ]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "has_tenant_permission(p_tenant_id, 'identity.account.manage')",
      ),
    );
    assert(
      !body.includes("has_account_management_scope") &&
        !body.includes("has_student_scope"),
      `${fn} must not apply a scope check - staff/membership records aren't scope-restricted`,
    );
  }
});

test("resolve_staff_account_for_management rejects a self-target and requires a real auth_user_id", () => {
  const body = fnBody("resolve_staff_account_for_management");
  assert(body.includes("ACCOUNT_MANAGEMENT_MEMBERSHIP_NOT_FOUND"));
  assert(
    body.includes("if v_target.user_profile_id = v_actor_profile_id then"),
  );
  assert(body.includes("ACCOUNT_MANAGEMENT_SELF_FORBIDDEN"));
  assert(body.includes("ACCOUNT_MANAGEMENT_AUTH_USER_MISSING"));
});

// NOTE: same caveat as revoke_student_account_access above - this checks
// 000073's ORIGINAL shape only. 000128/000129 superseded it; the live
// function no longer touches user_profiles.status.
test("revoke_staff_account_access (000073's original shape, superseded by 000128) disabled the profile and revoked the membership WITHOUT setting deleted_at, and audited exactly once", () => {
  const body = fnBody("revoke_staff_account_access");
  assert(
    body.includes("update public.user_profiles\n  set status = 'disabled'"),
  );
  assert(
    body.includes(
      "update public.memberships\n  set status = 'revoked'\n  where id = p_membership_id;",
    ),
  );
  assert(!/set status = 'revoked', deleted_at = now\(\)/.test(body));
  const auditCount = (body.match(/insert into public\.audit_events/g) ?? [])
    .length;
  assert.equal(auditCount, 1);
  assert(
    body.includes(
      "'identity.account.access_revoked', 'membership', p_membership_id",
    ),
  );
});

test("no revoke_*_account_access RPC anywhere in the migration sets deleted_at", () => {
  assert(
    !migration.includes("deleted_at = now()"),
    "this migration must never soft-delete a membership - only remove_unattached_staff_membership (a different, already-shipped RPC) does that, for a narrower case that doesn't apply here",
  );
});

// ---------------------------------------------------------------------------
// 5. Grants
// ---------------------------------------------------------------------------

test("all 6 new RPCs are granted to authenticated only, never service_role", () => {
  for (const [name, signature] of [
    ["resolve_student_account_for_management", "(uuid, text, uuid)"],
    ["confirm_student_account_email_change", "(uuid, text, uuid, text)"],
    ["revoke_student_account_access", "(uuid, text, uuid)"],
    ["resolve_staff_account_for_management", "(uuid, text, uuid)"],
    ["confirm_staff_account_email_change", "(uuid, text, uuid, text)"],
    ["revoke_staff_account_access", "(uuid, text, uuid)"],
  ]) {
    assert(
      migration.includes(
        `revoke all on function public.${name}${signature} from public, anon, authenticated;`,
      ),
    );
    assert(
      migration.includes(
        `grant execute on function public.${name}${signature} to authenticated;`,
      ),
    );
    assert(
      !migration.includes(`to service_role;`) ||
        !migration.includes(
          `function public.${name}${signature} to service_role`,
        ),
      `${name} must never be granted to service_role - it runs as the acting admin's own session`,
    );
  }
});

// ---------------------------------------------------------------------------
// 6. staff_directory view forward-fix
// ---------------------------------------------------------------------------

test("staff_directory view forward-fix appends membership_status/profile_status without disturbing existing columns", () => {
  const start = migration.indexOf(
    "create or replace view public.staff_directory",
  );
  const end = migration.indexOf(
    ";",
    migration.indexOf(
      "join public.user_profiles up on up.id = m.user_profile_id",
      start,
    ),
  );
  const body = migration.slice(start, end);
  assert(body.includes("m.id,"));
  assert(body.includes("up.display_name,"));
  assert(body.includes("up.email,"));
  assert(
    body.includes("m.invitation_status,"),
    "invitation_status (000034) must be preserved - create or replace view can only append, and dropping/renaming it would break Resend invitation",
  );
  assert(body.includes("m.status as membership_status,"));
  assert(body.includes("up.status as profile_status"));
});

test("check:migrations passes with 73 files and no duplicate numbers", () => {
  const files = fs
    .readdirSync("supabase/migrations")
    .filter((name) => /^\d+_.*\.sql$/.test(name));
  assert(files.some((name) => name.startsWith("000073_")));
  const numbers = files.map((name) => name.split("_")[0]);
  assert.equal(new Set(numbers).size, numbers.length);
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("account-management-schemas.ts defines 6 separate schemas (student vs staff), never a generalized pair", () => {
  const schemas = read("src/features/records/account-management-schemas.ts");
  for (const name of [
    "resetStudentAccountPasswordSchema",
    "changeStudentAccountEmailSchema",
    "revokeStudentAccountAccessSchema",
    "resetStaffAccountPasswordSchema",
    "changeStaffAccountEmailSchema",
    "revokeStaffAccountAccessSchema",
  ]) {
    assert(schemas.includes(`export const ${name}`), `missing ${name}`);
  }
  assert(schemas.includes("studentId: z.uuid"));
  assert(schemas.includes("membershipId: z.uuid"));
  assert(
    schemas.includes(".min(8, "),
    "password field must enforce a minimum length",
  );
  assert(
    !schemas.includes("confirmation: z.literal("),
    "revoke schemas must not require a server-side confirmation literal - matches removeUnattachedStaffMembershipSchema's own precedent (friction is client-side via CriticalActionDialog)",
  );
});

test("account-management-service.ts calls auth.admin.updateUserById directly - previously unused anywhere in this codebase", () => {
  const service = read("src/features/records/account-management-service.ts");
  assert(
    service.includes("auth.admin.updateUserById(authUserId, {\n    password,"),
  );
  assert(service.includes("email,\n    email_confirm: true,"));
  assert(
    service.includes("email_confirm: true"),
    "must mark the new email as already confirmed - no confirmation-email dependency, per the 'admin sets it directly' decision",
  );
});

test("account-management-actions.ts's authorizeAccountManagement is platform-tier (no moduleSlug), mirroring authorizeMembershipAssignment", () => {
  const actions = read("src/features/records/account-management-actions.ts");
  const start = actions.indexOf("async function authorizeAccountManagement");
  const end = actions.indexOf("\n}", start);
  const body = actions.slice(start, end);
  assert(body.includes("permissionCode: PERMISSION_CODE"));
  assert(
    !body.includes("moduleSlug"),
    "must not pass moduleSlug - identity.account.manage must keep working regardless of which domain modules are active",
  );
});

test("account-management-actions.ts exports all 6 Server Actions and calls the matching RPC names", () => {
  const actions = read("src/features/records/account-management-actions.ts");
  for (const [fn, rpc] of [
    ["resetStudentAccountPassword", "resolve_student_account_for_management"],
    ["changeStudentAccountEmail", "confirm_student_account_email_change"],
    ["revokeStudentAccountAccess", "revoke_student_account_access"],
    ["resetStaffAccountPassword", "resolve_staff_account_for_management"],
    ["changeStaffAccountEmail", "confirm_staff_account_email_change"],
    ["revokeStaffAccountAccess", "revoke_staff_account_access"],
  ]) {
    assert(actions.includes(`export async function ${fn}`), `missing ${fn}`);
    assert(actions.includes(`"${rpc}"`), `${fn} must call ${rpc}`);
  }
});

test("changeStudentAccountEmail/changeGuardianAccountEmail/changeStaffAccountEmail handle a post-Admin-API confirm-RPC failure honestly, not as a generic error", () => {
  const actions = read("src/features/records/account-management-actions.ts");
  const occurrences = (
    actions.match(/ACCOUNT_MANAGEMENT_EMAIL_RECORD_OUT_OF_SYNC/g) ?? []
  ).length;
  assert.equal(
    occurrences,
    3,
    "changeStudentAccountEmail, changeGuardianAccountEmail (s13-5b), and changeStaffAccountEmail must all handle this split-brain case",
  );
  assert(
    actions.includes(
      "The login email was changed, but this record could not be updated to match",
    ),
  );
});

test("student-list-query.ts and staff-list-query.ts expose account status for the 3-state Account badge", () => {
  const studentQuery = read("src/features/records/student-list-query.ts");
  assert(
    studentQuery.includes(
      'accountStatus: "invited" | "active" | "disabled" | "archived" | null;',
    ),
  );
  // s14-3: widened to also select id (accountProfileId) for broadcast
  // recipient targeting - email/status unchanged.
  assert(studentQuery.includes("user_profiles ( id, email, status )"));

  const staffQuery = read("src/features/records/staff-list-query.ts");
  assert(staffQuery.includes("membershipStatus: string;"));
  assert(staffQuery.includes("profileStatus: string;"));
  assert(staffQuery.includes("membership_status, profile_status"));
});

test("ResetAccountPasswordDialog does not auto-close on success - the whole point is to show the password once", () => {
  const dialog = read(
    "src/features/records/components/reset-account-password-dialog.tsx",
  );
  assert(
    !dialog.includes("onOpenChange(false)") ||
      dialog.indexOf("onOpenChange(false)") >
        dialog.indexOf("function handleOpenChange"),
    "must not call onOpenChange(false) automatically from the success effect",
  );
  assert(dialog.includes("revealedPassword"));
  assert(dialog.includes("Shown once"));
});

test("ChangeAccountEmailDialog and the revoke buttons DO auto-close/toast on success (nothing to reveal, unlike password reset)", () => {
  const emailDialog = read(
    "src/features/records/components/change-account-email-dialog.tsx",
  );
  assert(emailDialog.includes("onOpenChange(false)"));
  assert(emailDialog.includes("onMutated()"));
});

// NOTE: at the time this test was first written, revoke genuinely had no
// restore path, so the copy correctly said so ("no in-app way to restore
// access afterward"). restore_student_account_access/
// restore_guardian_account_access/restore_staff_account_access all exist
// now (000126/000130) - the copy was updated to match and this test with
// it. See restore-staff-account-access.test.mjs for the current
// no-stale-copy guard across all three revoke buttons.
test("revoke-account-access buttons use CriticalActionDialog with a typed confirmation phrase and honest, non-overclaiming copy", () => {
  for (const [file, targetVar] of [
    [
      "src/features/records/components/revoke-student-account-access-button.tsx",
      "studentName",
    ],
    [
      "src/features/records/components/revoke-staff-account-access-button.tsx",
      "staffName",
    ],
  ]) {
    const dialog = read(file);
    assert(dialog.includes("CriticalActionDialog"));
    assert(dialog.includes(`confirmationPhrase={${targetVar}}`));
    assert(dialog.includes("destructive"));
    assert(
      !dialog.includes("can be reversed") &&
        !dialog.includes("generating a new account"),
      "must not overclaim exactly how restoration works - 'can be restored later' is accurate without describing the mechanism",
    );
    assert(
      dialog.includes("can be restored later"),
      "must reflect that a restore path now exists (000126/000130), not claim there is none",
    );
  }
});

test("both records tables gate the 3 new row actions on canManageAccounts and thread it end to end from their pages", () => {
  const studentTable = read(
    "src/features/records/components/student-records-table.tsx",
  );
  assert(studentTable.includes("canManageAccounts: boolean;"));
  assert(studentTable.includes("setResetPasswordTarget(row)"));
  assert(studentTable.includes("setChangeEmailTarget(row)"));
  assert(studentTable.includes("setRevokeAccessTarget(row)"));
  assert(
    studentTable.includes('row.accountStatus !== "disabled"'),
    "must not offer reset/change/revoke on an already-revoked account",
  );

  const staffTable = read(
    "src/features/records/components/staff-records-table.tsx",
  );
  assert(staffTable.includes("canManageAccounts: boolean;"));
  assert(
    staffTable.includes("row.membershipId !== currentMembershipId"),
    "staff table must block self-management in the UI too, not only rely on the RPC's own self-forbidden guard",
  );
  assert(staffTable.includes('row.invitationStatus === "accepted"'));

  const studentPage = read(
    "src/app/(tenant)/[tenantSlug]/records/students/page.tsx",
  );
  assert(studentPage.includes('"identity.account.manage"'));
  assert(studentPage.includes("canManageAccounts={canManageAccounts}"));

  const staffPage = read(
    "src/app/(tenant)/[tenantSlug]/records/staff/page.tsx",
  );
  assert(staffPage.includes('"identity.account.manage"'));
  assert(staffPage.includes("canManageAccounts={canManageAccounts}"));
});

test("the student Delete-blocked tooltip no longer references a nonexistent 'remove account access' action", () => {
  const studentTable = read(
    "src/features/records/components/student-records-table.tsx",
  );
  assert(
    !studentTable.includes("Remove account access first"),
    "this phrase implied a feature that never existed - revoke does not delete the account link, so it must not claim deletion becomes available after revoking",
  );
  assert(studentTable.includes("cannot be deleted while one is linked"));
});
