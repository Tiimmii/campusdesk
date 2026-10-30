import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000075_identity_student_account_removal.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000075`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// ---------------------------------------------------------------------------
// resolve_student_account_for_removal
// ---------------------------------------------------------------------------

test("resolve_student_account_for_removal validates actor/tenant/permission/scope/account like the 000073 RPCs, gates on the tenant's optional policy, and returns a nullable auth_user_id (not an error) when the invite never attached one", () => {
  const body = fnBody("resolve_student_account_for_removal");
  assert(body.includes("ACCOUNT_MANAGEMENT_PROFILE_REQUIRED"));
  assert(body.includes("ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND"));
  assert(body.includes("ACCOUNT_MANAGEMENT_TENANT_SUSPENDED"));
  assert(body.includes("ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE"));
  assert(
    body.includes(
      "has_tenant_permission(p_tenant_id, 'identity.account.manage')",
    ),
  );
  assert(
    body.includes("v_tenant.student_account_requirement <> 'optional'") &&
      body.includes("ACCOUNT_REMOVAL_NOT_OPTIONAL"),
    "removal must be blocked outside 'optional' tenants",
  );
  assert(body.includes("has_account_management_scope("));
  assert(body.includes("ACCOUNT_MANAGEMENT_NO_ACCOUNT"));
  assert(
    body.includes("v_account.user_profile_id = v_actor_profile_id") &&
      body.includes("ACCOUNT_MANAGEMENT_SELF_FORBIDDEN"),
  );
  assert(
    !body.includes("ACCOUNT_MANAGEMENT_AUTH_USER_MISSING"),
    "unlike resolve_student_account_for_management, a missing auth_user_id is not an error here - there's simply nothing to delete via the Admin API",
  );
  assert(body.includes("returns table (auth_user_id uuid)"));
});

test("resolve_student_account_for_removal is read-only - no update/delete/insert statements", () => {
  const body = fnBody("resolve_student_account_for_removal");
  assert(!/\bupdate\s+public\./i.test(body));
  assert(!/\bdelete\s+from\s+public\./i.test(body));
  assert(!/\binsert\s+into\s+public\./i.test(body));
});

// ---------------------------------------------------------------------------
// finalize_student_account_removal
// ---------------------------------------------------------------------------

test("finalize_student_account_removal re-validates every guard from resolve (defense in depth against a race between the two calls)", () => {
  const body = fnBody("finalize_student_account_removal");
  assert(body.includes("ACCOUNT_MANAGEMENT_PROFILE_REQUIRED"));
  assert(
    body.includes("v_tenant.student_account_requirement <> 'optional'") &&
      body.includes("ACCOUNT_REMOVAL_NOT_OPTIONAL"),
  );
  assert(body.includes("has_account_management_scope("));
  assert(body.includes("ACCOUNT_MANAGEMENT_NO_ACCOUNT"));
  assert(
    body.includes("v_account.user_profile_id = v_actor_profile_id") &&
      body.includes("ACCOUNT_MANAGEMENT_SELF_FORBIDDEN"),
  );
});

test("finalize_student_account_removal has the #variable_conflict use_column pragma - it deletes by bare `id` against tables (student_accounts, user_profiles) that both have their own id column, the exact ambiguous-column shape that has regressed twice already this session", () => {
  const body = fnBody("finalize_student_account_removal");
  assert(
    body.includes("#variable_conflict use_column"),
    "returns table (id uuid) declares an `id` variable; `delete ... where id = ...` against student_accounts/user_profiles is ambiguous without this pragma",
  );
});

test("finalize_student_account_removal deletes student_accounts BEFORE user_profiles (student_accounts has RESTRICT FKs onto both user_profiles and memberships, confirmed via a live FK audit) and never touches the students table itself", () => {
  const body = fnBody("finalize_student_account_removal");
  const accountsDeleteIndex = body.indexOf(
    "delete from public.student_accounts where id = v_account.id;",
  );
  const profilesDeleteIndex = body.indexOf(
    "delete from public.user_profiles where id = v_account.user_profile_id;",
  );
  assert(accountsDeleteIndex !== -1, "must delete the student_accounts row");
  assert(profilesDeleteIndex !== -1, "must delete the user_profiles row");
  assert(
    accountsDeleteIndex < profilesDeleteIndex,
    "student_accounts must be deleted first - it RESTRICTs deleting user_profiles/memberships out from under it",
  );
  assert(
    !/delete\s+from\s+public\.students\b/i.test(body),
    "the students row and its academic/exam history must never be touched by account removal",
  );
  assert(
    !/delete\s+from\s+public\.memberships\b/i.test(body),
    "memberships is deleted via user_profiles' own ON DELETE CASCADE, not an explicit statement",
  );
});

test("finalize_student_account_removal does not audit itself - it involves an external Admin API call between resolve and finalize (deleteUser), so the audit is recorded from the TypeScript Server Action after the real outcome is known, matching confirm_student_account_email_change's exact precedent", () => {
  const body = fnBody("finalize_student_account_removal");
  assert(!body.includes("insert into public.audit_events"));
});

// ---------------------------------------------------------------------------
// Grants
// ---------------------------------------------------------------------------

test("both RPCs are granted to authenticated only, never service_role or anon", () => {
  for (const fn of [
    "resolve_student_account_for_removal",
    "finalize_student_account_removal",
  ]) {
    assert(
      migration.includes(
        `revoke all on function public.${fn}(uuid, text, uuid) from public, anon, authenticated;`,
      ),
    );
    assert(
      migration.includes(
        `grant execute on function public.${fn}(uuid, text, uuid) to authenticated;`,
      ),
    );
    assert(
      !migration.includes(
        `grant execute on function public.${fn}(uuid, text, uuid) to service_role;`,
      ),
    );
  }
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("deleteAccountAuthUser calls auth.admin.deleteUser via the service-role client - the first deletion (not just update) of an auth.users row anywhere in this codebase", () => {
  const service = read("src/features/records/account-management-service.ts");
  assert(service.includes("export async function deleteAccountAuthUser"));
  assert(service.includes("supabase.auth.admin.deleteUser(authUserId)"));
  assert(service.includes("createServiceRoleSupabaseClient()"));
});

test("removeStudentAccountSchema exists, is student-only (no staff/membership equivalent), and has no confirmation-literal field", () => {
  const schemas = read("src/features/records/account-management-schemas.ts");
  const start = schemas.indexOf("export const removeStudentAccountSchema");
  assert(start !== -1);
  const block = schemas.slice(start, start + 250);
  assert(block.includes("studentId"));
  assert(!block.includes("confirmation"));
  assert(
    !schemas.includes("removeStaffAccountSchema"),
    "account removal is student-only per the explicit ask - no staff equivalent",
  );
});

test("removeStudentAccount follows the resolve -> conditional Admin API delete -> finalize -> audit -> revalidate sequence, skipping the Admin API call when auth_user_id is null", () => {
  const actions = read("src/features/records/account-management-actions.ts");
  const start = actions.indexOf("export async function removeStudentAccount");
  assert(start !== -1);
  const end = actions.indexOf("export async function", start + 1);
  const body = actions.slice(start, end === -1 ? undefined : end);

  const resolveIndex = body.indexOf(
    'rpc(\n    "resolve_student_account_for_removal"',
  );
  const deleteIndex = body.indexOf("deleteAccountAuthUser(");
  const finalizeIndex = body.indexOf('"finalize_student_account_removal"');
  const auditIndex = body.indexOf("recordAuditEvent(");

  assert(resolveIndex !== -1, "must call resolve_student_account_for_removal");
  assert(deleteIndex !== -1, "must call deleteAccountAuthUser");
  assert(finalizeIndex !== -1, "must call finalize_student_account_removal");
  assert(auditIndex !== -1, "must audit after finalize succeeds");
  assert(
    resolveIndex < deleteIndex &&
      deleteIndex < finalizeIndex &&
      finalizeIndex < auditIndex,
    "the four steps must happen in resolve -> delete -> finalize -> audit order",
  );
  assert(
    body.includes(
      "if (identity.auth_user_id && !identity.has_other_memberships) {",
    ),
    "the Admin API delete call must be conditional - a null auth_user_id has nothing to delete, and has_other_memberships true means the shared login is still in use at another tenant (000128) and must not be deleted",
  );
  assert(body.includes("AUDIT_ACTIONS.ACCOUNT_REMOVED"));
  assert(body.includes("AUDIT_ENTITY_TYPES.STUDENT"));
});

test("mapAccountManagementRpcError maps ACCOUNT_REMOVAL_NOT_OPTIONAL to a clear conflict, not a generic internal error", () => {
  const actions = read("src/features/records/account-management-actions.ts");
  const start = actions.indexOf(
    'message.includes("ACCOUNT_REMOVAL_NOT_OPTIONAL")',
  );
  assert(start !== -1);
  assert(actions.slice(start, start + 150).includes('"CONFLICT"'));
});

test("AUDIT_ACTIONS.ACCOUNT_REMOVED exists with a description, matching identity.account.removed", () => {
  const events = read("src/lib/audit/events.ts");
  assert(events.includes('ACCOUNT_REMOVED: "identity.account.removed"'));
  assert(events.includes("[AUDIT_ACTIONS.ACCOUNT_REMOVED]:"));
});

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------

test("RemoveStudentAccountButton uses CriticalActionDialog with a typed confirmation phrase and honest, non-overclaiming copy", () => {
  const button = read(
    "src/features/records/components/remove-student-account-button.tsx",
  );
  assert(button.includes("CriticalActionDialog"));
  assert(button.includes("confirmationPhrase={studentName}"));
  assert(button.includes("removeStudentAccount"));
  assert(
    button.includes("Permanently deletes"),
    "the copy must be explicit that this is a real deletion, unlike revoke's disable-only wording",
  );
});

test("student-records-table wires both Create account and Remove account row actions, correctly gated, in both the active and archived action lists", () => {
  const table = read(
    "src/features/records/components/student-records-table.tsx",
  );
  assert(
    table.includes(
      'import { RemoveStudentAccountButton } from "@/features/records/components/remove-student-account-button";',
    ),
  );

  const createCount = (table.match(/label: "Create account"/g) ?? []).length;
  const removeCount = (table.match(/label: "Remove account"/g) ?? []).length;
  assert.equal(
    createCount,
    1,
    "Create account only makes sense on the active (editable) row-actions list",
  );
  assert.equal(
    removeCount,
    2,
    "Remove account must be available on both the active AND archived row-actions lists - it's the only in-app way to clear the account link that blocks hard delete",
  );

  assert(
    table.includes(
      '!row.hasAccount &&\n                                    studentAccountRequirement !== "disabled"',
    ),
  );
  assert(
    table.includes(
      'row.hasAccount &&\n                                    studentAccountRequirement === "optional"',
    ),
  );
  assert(table.includes("setRemoveAccountTarget(row)"));
  assert(table.includes("removeAccountTarget ? ("));
});

test("studentAccountRequirement is fetched whenever EITHER canManage OR canManageAccounts is true - fetching only on canManage would force it to 'disabled' (hiding Create/Remove account) for an actor who holds identity.account.manage but not records.student.manage, a real independently-configurable combination (both permissions are unlocked for ict_administrator)", () => {
  const section = read(
    "src/features/records/components/student-records-section.tsx",
  );
  assert(
    section.includes(
      "canManage || canManageAccounts\n      ? getStudentAccountRequirement(tenantId)",
    ),
  );
});

test("the archived Delete tooltip mentions Remove account when the viewer can actually use it, and falls back to the old wording otherwise", () => {
  const table = read(
    "src/features/records/components/student-records-table.tsx",
  );
  assert(table.includes('Use "Remove account" to unlink it first.'));
  assert(
    table.includes("Revoking access does not remove the link."),
    "the fallback copy for a viewer without canManageAccounts (or an optional policy) must stay accurate",
  );
});
