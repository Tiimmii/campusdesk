import { existsSync, readFileSync } from "node:fs";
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

// Story s13-5b: parent/guardian accounts and dashboard. Mirrors the
// student account system (000024/000027/000073/000075) almost exactly -
// see this test's assertions for the two deliberate structural
// differences: guardians reuse their record's own nullable `email` field
// (no separate accountEmail field) and resolve dashboard data through
// MULTIPLE linked students (student_guardians), not a 1:1 relationship.

const requiredPaths = [
  "supabase/migrations/000121_guardian_accounts_and_invitations.sql",
  "supabase/migrations/000122_guardian_dashboard_self_service.sql",
  "supabase/migrations/000123_guardian_account_email_sync_fix.sql",
  "src/features/records/guardian-account-policy.ts",
  "src/features/records/guardian-invitation-service.ts",
  "src/features/records/guardian-dashboard-queries.ts",
  "src/features/records/guardian-actions.ts",
  "src/features/records/guardian-schemas.ts",
  "src/features/records/guardian-list-query.ts",
  "src/features/records/guardian-queries.ts",
  "src/features/records/account-management-actions.ts",
  "src/features/records/account-management-schemas.ts",
  "src/features/records/components/guardian-records-table.tsx",
  "src/features/records/components/guardian-records-section.tsx",
  "src/features/records/components/guardian-record-form.tsx",
  "src/features/records/components/revoke-guardian-account-access-button.tsx",
  "src/features/records/components/remove-guardian-account-button.tsx",
  "src/features/records/components/resend-guardian-invitation-button.tsx",
  "src/app/(tenant)/[tenantSlug]/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const accountsMigration = read(
  "supabase/migrations/000121_guardian_accounts_and_invitations.sql",
);
const dashboardMigration = read(
  "supabase/migrations/000122_guardian_dashboard_self_service.sql",
);
const accountPolicy = read("src/features/records/guardian-account-policy.ts");
const invitationService = read(
  "src/features/records/guardian-invitation-service.ts",
);
const dashboardQueries = read(
  "src/features/records/guardian-dashboard-queries.ts",
);
const guardianActions = read("src/features/records/guardian-actions.ts");
const guardianSchemas = read("src/features/records/guardian-schemas.ts");
const guardianListQuery = read("src/features/records/guardian-list-query.ts");
const accountManagementActions = read(
  "src/features/records/account-management-actions.ts",
);
const accountManagementSchemas = read(
  "src/features/records/account-management-schemas.ts",
);
const guardianRecordsTable = read(
  "src/features/records/components/guardian-records-table.tsx",
);
const guardianRecordsSection = read(
  "src/features/records/components/guardian-records-section.tsx",
);
const guardianRecordForm = read(
  "src/features/records/components/guardian-record-form.tsx",
);
const tenantPage = read("src/app/(tenant)/[tenantSlug]/page.tsx");
const emailSyncFixMigration = read(
  "supabase/migrations/000123_guardian_account_email_sync_fix.sql",
);

// --- Migration: guardian_accounts + claim/finalize RPCs --------------------

assert(
  accountsMigration.includes("create table public.guardian_accounts"),
  "000121 must create the guardian_accounts table",
);
assert(
  accountsMigration.includes(
    "constraint guardian_accounts_guardian_id_key unique (guardian_id)",
  ),
  "guardian_accounts must be unique per guardian, mirroring student_accounts",
);
assert(
  accountsMigration.includes(
    "create or replace function public.claim_guardian_invitation_attempt(",
  ) &&
    accountsMigration.includes(
      "create or replace function public.finalize_guardian_invitation_attempt(",
    ),
  "claim/finalize_guardian_invitation_attempt RPCs must exist",
);
assert(
  accountsMigration.includes("p_provider_error_detail text default null"),
  "finalize_guardian_invitation_attempt must include p_provider_error_detail from day one (avoiding the 000027 overload pitfall)",
);
assert(
  accountsMigration.includes("slug = 'parent_guardian'") &&
    accountsMigration.includes("v_guardian_role_template"),
  "claim_guardian_invitation_attempt must assign the parent_guardian role template",
);
assert(
  (accountsMigration.match(/GUARDIAN_INVITATION_FORBIDDEN/g) ?? []).length >
    0 && accountsMigration.includes("records.guardian.manage"),
  "actor authorization must check records.guardian.manage",
);
assert(
  accountsMigration.includes("not exists (") &&
    accountsMigration.includes(
      "select 1 from public.student_guardians sg where sg.guardian_id = p_guardian_id",
    ),
  "actor scope check must mirror has_guardian_scope's own no-links-yet branch",
);

// --- Migration: account-management RPCs -------------------------------------

for (const rpcName of [
  "has_guardian_account_management_scope",
  "resolve_guardian_account_for_management",
  "confirm_guardian_account_email_change",
  "revoke_guardian_account_access",
  "resolve_guardian_account_for_removal",
  "finalize_guardian_account_removal",
]) {
  assert(
    accountsMigration.includes(`function public.${rpcName}(`),
    `Missing guardian account-management RPC: ${rpcName}`,
  );
}
assert(
  accountsMigration.includes(
    "v_tenant.parent_account_requirement <> 'optional'",
  ) && accountsMigration.includes("ACCOUNT_REMOVAL_NOT_OPTIONAL"),
  "guardian account removal must be gated to parent_account_requirement = 'optional', mirroring 000075's student gate",
);

// --- Migration: activate_initial_admin_membership no longer excludes -------
// parent_guardian, since it now has a real invitation path.

assert(
  !accountsMigration.includes("rt.slug <> 'parent_guardian'"),
  "activate_initial_admin_membership must no longer exclude parent_guardian (000111's exclusion reasoning no longer applies)",
);
assert(
  accountsMigration.includes(
    "create or replace function public.activate_initial_admin_membership()",
  ),
  "000121 must forward-fix activate_initial_admin_membership",
);

// --- Migration: self-service dashboard RPCs ---------------------------------

for (const rpcName of [
  "get_own_linked_students",
  "get_own_linked_students_fee_summary",
  "list_own_linked_students_published_results",
]) {
  assert(
    dashboardMigration.includes(`function public.${rpcName}(`),
    `Missing guardian dashboard self-service RPC: ${rpcName}`,
  );
}
assert(
  dashboardMigration.includes("ases.status = 'submitted'") &&
    dashboardMigration.includes("ases.grading_status = 'graded'"),
  "list_own_linked_students_published_results must require both submitted and fully graded, matching list_published_assessment_results' own no-partial-publication standard",
);
assert(
  dashboardMigration.includes("guardian_accounts ga") &&
    dashboardMigration.includes("student_guardians sg"),
  "dashboard RPCs must resolve auth.uid() -> guardian_accounts -> student_guardians (one hop deeper than the student self-service RPCs)",
);

// --- TypeScript: dashboard query wrappers degrade to [] on RPC error -------

for (const [fnName, rpcName] of [
  ["getOwnLinkedStudents", "get_own_linked_students"],
  ["getOwnLinkedStudentsFeeSummary", "get_own_linked_students_fee_summary"],
  [
    "listOwnLinkedStudentsPublishedResults",
    "list_own_linked_students_published_results",
  ],
]) {
  const start = dashboardQueries.indexOf(`export async function ${fnName}(`);
  assert(start >= 0, `guardian-dashboard-queries.ts must export ${fnName}`);
  const end = dashboardQueries.indexOf("\n}", start);
  const body = dashboardQueries.slice(start, end);
  assert(body.includes(`"${rpcName}"`), `${fnName} must call ${rpcName}`);
  assert(
    body.includes("if (error) {") && body.includes("return [];"),
    `${fnName} must degrade to an empty list on error, not throw`,
  );
}

// --- TypeScript: account policy/invitation service --------------------------

assert(
  accountPolicy.includes("export function resolveGuardianAccountDecision"),
  "guardian-account-policy.ts must export resolveGuardianAccountDecision",
);
assert(
  invitationService.includes(
    "export async function deliverGuardianInvitation",
  ) &&
    invitationService.includes("claim_guardian_invitation_attempt") &&
    invitationService.includes("finalize_guardian_invitation_attempt"),
  "guardian-invitation-service.ts must call the new claim/finalize RPCs",
);
assert(
  invitationService.includes("invitation-policy.mjs"),
  "guardian invitation delivery must reuse the domain-agnostic invitation-policy helpers, not duplicate provider-error handling",
);

// --- TypeScript: createGuardian/updateGuardian wire the account decision ---

assert(
  guardianActions.includes("resolveGuardianAccountDecision(") &&
    guardianActions.includes("deliverAndAuditGuardianAccount"),
  "createGuardian/updateGuardian must call the account decision + delivery pipeline",
);
assert(
  guardianActions.includes("readGuardianAccountRequirement") &&
    guardianActions.includes("parent_account_requirement"),
  "guardian-actions.ts must read parent_account_requirement (not student_account_requirement)",
);
assert(
  guardianActions.includes(
    'accountDecision.kind === "create" && !validEmail(parsed.data.email)',
  ),
  "account creation must be rejected when the guardian record has no valid email (Resolved Decision 4)",
);
// --- TypeScript: requestAccount field on the guardian schemas --------------
// Guardians reuse their record's own `email` field for the account login
// (accountEmail is used only as a local variable name in guardian-
// actions.ts, never as a distinct form field/schema key like students'
// separate accountEmail input).

assert(
  guardianSchemas.includes("requestAccount: requestAccountField"),
  "createGuardianSchema must add requestAccount",
);
assert(
  !guardianSchemas.includes('name: "accountEmail"') &&
    !guardianActions.includes('formData.get("accountEmail")'),
  "guardians must never read a separate accountEmail form field like students do",
);

// --- Code-review fix: guardians.email vs the real account login email -----
// (user_profiles.email/invitation_email) must never silently desync in
// either direction, since guardians (unlike students) reuse one field for
// both purposes. Direction 1: locking the record-edit Email field once an
// account exists, so it can't be edited out of sync with the real login.
// Direction 2: confirm_guardian_account_email_change also writes back to
// guardians.email, so using "Change email" doesn't leave the table's own
// Email column permanently stale.

assert(
  guardianRecordForm.includes("readOnly?: boolean") &&
    guardianRecordForm.includes("readOnly={field.readOnly}"),
  "GuardianRecordFormField must support a readOnly text field, needed to lock the Email field once an account exists",
);
assert(
  guardianRecordsTable.includes("readOnly: editingGuardian.hasAccount"),
  "The guardian edit form's Email field must be locked read-only once hasAccount is true, or editing it silently desyncs from the real account login email",
);
assert(
  emailSyncFixMigration.includes(
    "create or replace function public.confirm_guardian_account_email_change(",
  ) &&
    emailSyncFixMigration.includes("update public.guardians") &&
    emailSyncFixMigration.includes("set email = v_new_email"),
  "confirm_guardian_account_email_change must also sync guardians.email, or the Guardians table shows a stale email after a Change Email action",
);

// --- TypeScript: account-management actions for guardians -------------------

for (const actionName of [
  "resetGuardianAccountPassword",
  "changeGuardianAccountEmail",
  "revokeGuardianAccountAccess",
  "resendGuardianAccountInvitation",
  "removeGuardianAccount",
]) {
  assert(
    accountManagementActions.includes(`export async function ${actionName}(`),
    `account-management-actions.ts must export ${actionName}`,
  );
}
assert(
  accountManagementActions.includes("AUDIT_ENTITY_TYPES.GUARDIAN"),
  "guardian account-management actions must audit with entityType GUARDIAN, not STUDENT",
);
for (const schemaName of [
  "resetGuardianAccountPasswordSchema",
  "changeGuardianAccountEmailSchema",
  "revokeGuardianAccountAccessSchema",
  "resendGuardianAccountInvitationSchema",
  "removeGuardianAccountSchema",
]) {
  assert(
    accountManagementSchemas.includes(`export const ${schemaName}`),
    `account-management-schemas.ts must export ${schemaName}`,
  );
}

// --- TypeScript: hasAccount/accountStatus on guardian list rows ------------

assert(
  guardianListQuery.includes("hasAccount: boolean") &&
    guardianListQuery.includes("accountStatus:") &&
    guardianListQuery.includes("guardian_accounts"),
  "GuardianRow must carry hasAccount/accountStatus, sourced from guardian_accounts",
);

// --- UI: account controls reachable from the guardian table -----------------

for (const token of [
  "function AccountCell",
  "RevokeGuardianAccountAccessButton",
  "RemoveGuardianAccountButton",
  "ResendGuardianInvitationButton",
  "SendPasswordResetLinkDialog",
  "ChangeAccountEmailDialog",
  'targetFieldName="guardianId"',
]) {
  assert(
    guardianRecordsTable.includes(token),
    `guardian-records-table.tsx must include: ${token}`,
  );
}
assert(
  guardianRecordsSection.includes("guardianAccountFields(") &&
    guardianRecordsSection.includes("getGuardianAccountRequirement"),
  "guardian-records-section.tsx create form must thread the account requirement into field building",
);
assert(
  guardianRecordForm.includes('kind === "checkbox"'),
  "GuardianRecordForm must support a checkbox field kind for the account-creation toggle",
);

// --- Dashboard: ParentGuardianDashboard wired into the role switch ---------

assert(
  tenantPage.includes("async function ParentGuardianDashboard(") &&
    tenantPage.includes('roleTemplateSlug === "parent_guardian"') &&
    tenantPage.includes("<ParentGuardianDashboard"),
  "page.tsx must render ParentGuardianDashboard for the parent_guardian role",
);
assert(
  tenantPage.includes("getOwnLinkedStudents(") &&
    tenantPage.includes("getOwnLinkedStudentsFeeSummary(") &&
    tenantPage.includes("listOwnLinkedStudentsPublishedResults("),
  "ParentGuardianDashboard must call all three self-service dashboard queries",
);
assert(
  tenantPage.includes('title="Attendance"') &&
    tenantPage.includes('title="Announcements"'),
  "ParentGuardianDashboard must keep the same honest Attendance/Announcements placeholders as StudentDashboard (Resolved Decision 9)",
);
assert(
  tenantPage.includes("Contact your school directly"),
  "AC1 requires a support/contact route - Resolved Decision 10 promises an honest placeholder, not a fabricated ticket/chat affordance",
);

console.log("Parent/guardian accounts and dashboard (Story s13-5b) verified.");
