import "server-only";

export const AUDIT_OUTCOMES = {
  SUCCESS: "success",
  FAILURE: "failure",
  DENIED: "denied",
  PENDING: "pending",
} as const;

export const AUDIT_SOURCES = {
  NEXT_APP: "next_app",
  SERVER_ACTION: "server_action",
  ROUTE_HANDLER: "route_handler",
  SYSTEM: "system",
} as const;

export const AUDIT_ENTITY_TYPES = {
  AUTH: "auth",
  TENANT: "tenant",
  MEMBERSHIP: "membership",
  ROLE_TEMPLATE_PERMISSION: "role_template_permission",
  MODULE_ACTIVATION: "module_activation",
  ACCESS_REQUEST: "access_request",
  AUDIT: "audit",
  ACADEMIC_SESSION: "academic_session",
  ACADEMIC_TERM: "academic_term",
  ACADEMIC_LEVEL: "academic_level",
  LEVEL_CATEGORY: "level_category",
  DEPARTMENT: "department",
  SUBJECT: "subject",
  STUDENT: "student",
  GUARDIAN: "guardian",
  STUDENT_GUARDIAN_LINK: "student_guardian_link",
  STAFF: "staff",
  PROSPECT: "prospect",
  PROSPECT_GUARDIAN_LINK: "prospect_guardian_link",
  ADMISSIONS_REQUIREMENT: "admissions_requirement",
  ADMISSION_PERIOD: "admission_period",
  APPROVAL_REQUEST: "approval_request",
  ASSISTANT_TOOL: "assistant_tool",
} as const;

export const AUDIT_MODULE_SLUGS = {
  PLATFORM: "platform",
  RECORDS: "records",
  ADMISSIONS: "admissions",
} as const;

export const AUDIT_ACTIONS = {
  AUTH_SIGN_IN_SUCCESS: "auth.sign_in.success",
  AUTH_SIGN_IN_FAILURE: "auth.sign_in.failure",
  AUTH_SIGN_OUT_SUCCESS: "auth.sign_out.success",
  AUTH_RECOVERY_REQUESTED: "auth.recovery.requested",
  AUTH_PASSWORD_UPDATED: "auth.password.updated",
  TENANT_CREATED: "tenant.created",
  TENANT_UPDATED: "tenant.updated",
  MEMBERSHIP_CREATED: "membership.created",
  MEMBERSHIP_UPDATED: "membership.updated",
  MEMBERSHIP_REMOVED: "membership.removed",
  MEMBERSHIP_INVITATION_SENT: "membership.invitation.sent",
  MEMBERSHIP_INVITATION_RETRIED: "membership.invitation.retried",
  MEMBERSHIP_INVITATION_FAILED: "membership.invitation.failed",
  MEMBERSHIP_INVITATION_OUTCOME_UNKNOWN:
    "membership.invitation.outcome_unknown",
  MEMBERSHIP_INVITATION_ACCEPTED: "membership.invitation.accepted",
  ROLE_TEMPLATE_PERMISSION_UPDATED: "role_template_permission.updated",
  MODULE_ACTIVATION_UPDATED: "module_activation.updated",
  INSTITUTION_PROFILE_UPDATED: "institution_profile.updated",
  ACCOUNT_EXPECTATIONS_UPDATED: "account_expectations.updated",
  TENANT_BRANDING_UPDATED: "tenant_branding.updated",
  ACADEMIC_STRUCTURE_CREATED: "academic_structure.created",
  ACADEMIC_STRUCTURE_UPDATED: "academic_structure.updated",
  ACADEMIC_STRUCTURE_STATUS_CHANGED: "academic_structure.status_changed",
  ACCESS_REQUEST_SUBMITTED: "access_request.submitted",
  ACCESS_REQUEST_STATUS_UPDATED: "access_request.status_updated",
  AUDIT_RECORDED: "audit.recorded",
  ASSISTANT_TOOL_INVOKED: "assistant.tool.invoked",
  ASSISTANT_SETTING_UPDATED: "assistant.setting.updated",
  RECORDS_STUDENT_CREATED: "records.student.created",
  RECORDS_STUDENT_UPDATED: "records.student.updated",
  RECORDS_STUDENT_STATUS_CHANGED: "records.student.status_changed",
  RECORDS_GUARDIAN_CREATED: "records.guardian.created",
  RECORDS_GUARDIAN_UPDATED: "records.guardian.updated",
  RECORDS_GUARDIAN_STATUS_CHANGED: "records.guardian.status_changed",
  RECORDS_GUARDIAN_LINK_CREATED: "records.guardian_link.created",
  RECORDS_GUARDIAN_LINK_REMOVED: "records.guardian_link.removed",
  RECORDS_STAFF_CREATED: "records.staff.created",
  RECORDS_STAFF_UPDATED: "records.staff.updated",
  RECORDS_STAFF_STATUS_CHANGED: "records.staff.status_changed",
  RECORDS_PROSPECT_CREATED: "records.prospect.created",
  RECORDS_PROSPECT_UPDATED: "records.prospect.updated",
  RECORDS_PROSPECT_STATUS_CHANGED: "records.prospect.status_changed",
  MEMBERSHIP_BULK_IMPORT_STARTED: "membership.bulk_import.started",
  MEMBERSHIP_BULK_IMPORT_COMPLETED: "membership.bulk_import.completed",
  MEMBERSHIP_BULK_IMPORT_CANCELLED: "membership.bulk_import.cancelled",
  MEMBERSHIP_BULK_IMPORT_RETRIED: "membership.bulk_import.retried",
  RECORDS_STUDENT_BULK_IMPORT_STARTED: "records.student_bulk_import.started",
  RECORDS_STUDENT_BULK_IMPORT_COMPLETED:
    "records.student_bulk_import.completed",
  RECORDS_STUDENT_BULK_IMPORT_CANCELLED:
    "records.student_bulk_import.cancelled",
  RECORDS_STUDENT_BULK_IMPORT_RETRIED: "records.student_bulk_import.retried",
  ADMISSIONS_REQUIREMENTS_CREATED: "admissions_requirements.created",
  ADMISSIONS_REQUIREMENTS_UPDATED: "admissions_requirements.updated",
  ADMISSIONS_REQUIREMENTS_STATUS_CHANGED:
    "admissions_requirements.status_changed",
  ADMISSIONS_REQUIREMENTS_COPIED: "admissions_requirements.copied",
  ADMISSIONS_REQUIREMENTS_INITIALIZED: "admissions_requirements.initialized",
  ADMISSION_PERIOD_CREATED: "admission_period.created",
  ADMISSION_PERIOD_UPDATED: "admission_period.updated",
  ADMISSION_PERIOD_ARCHIVED: "admission_period.archived",
  ACCOUNT_PASSWORD_RESET: "identity.account.password_reset",
  ACCOUNT_EMAIL_CHANGED: "identity.account.email_changed",
  ACCOUNT_ACCESS_REVOKED: "identity.account.access_revoked",
  ACCOUNT_ACCESS_RESTORED: "identity.account.access_restored",
  ACCOUNT_REMOVED: "identity.account.removed",
  ROLE_TEMPLATE_CHANGE_PROPOSED: "role_template.change_proposed",
  ROLE_TEMPLATE_CHANGE_APPROVED: "role_template.change_approved",
  ROLE_TEMPLATE_CHANGE_REJECTED: "role_template.change_rejected",
} as const;

export type AuditOutcome = (typeof AUDIT_OUTCOMES)[keyof typeof AUDIT_OUTCOMES];
export type AuditSource = (typeof AUDIT_SOURCES)[keyof typeof AUDIT_SOURCES];
export type AuditEntityType =
  (typeof AUDIT_ENTITY_TYPES)[keyof typeof AUDIT_ENTITY_TYPES];
export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

const AUDIT_DESCRIPTIONS: Record<AuditAction, string> = {
  [AUDIT_ACTIONS.AUTH_SIGN_IN_SUCCESS]: "User sign-in succeeded.",
  [AUDIT_ACTIONS.AUTH_SIGN_IN_FAILURE]: "User sign-in failed.",
  [AUDIT_ACTIONS.AUTH_SIGN_OUT_SUCCESS]: "User signed out.",
  [AUDIT_ACTIONS.AUTH_RECOVERY_REQUESTED]: "Password recovery was requested.",
  [AUDIT_ACTIONS.AUTH_PASSWORD_UPDATED]: "Password was updated.",
  [AUDIT_ACTIONS.TENANT_CREATED]: "School was created.",
  [AUDIT_ACTIONS.TENANT_UPDATED]: "School was updated.",
  [AUDIT_ACTIONS.MEMBERSHIP_CREATED]: "Membership was created.",
  [AUDIT_ACTIONS.MEMBERSHIP_UPDATED]: "Membership was updated.",
  [AUDIT_ACTIONS.MEMBERSHIP_REMOVED]: "Membership was removed.",
  [AUDIT_ACTIONS.MEMBERSHIP_INVITATION_SENT]:
    "Initial administrator invitation was sent.",
  [AUDIT_ACTIONS.MEMBERSHIP_INVITATION_RETRIED]:
    "Initial administrator invitation was retried.",
  [AUDIT_ACTIONS.MEMBERSHIP_INVITATION_FAILED]:
    "Initial administrator invitation failed.",
  [AUDIT_ACTIONS.MEMBERSHIP_INVITATION_OUTCOME_UNKNOWN]:
    "Initial administrator invitation outcome requires confirmation.",
  [AUDIT_ACTIONS.MEMBERSHIP_INVITATION_ACCEPTED]:
    "Initial administrator invitation was accepted and the membership was activated.",
  [AUDIT_ACTIONS.ROLE_TEMPLATE_PERMISSION_UPDATED]:
    "Role-template permission mapping was updated.",
  [AUDIT_ACTIONS.MODULE_ACTIVATION_UPDATED]:
    "School module activation was updated.",
  [AUDIT_ACTIONS.INSTITUTION_PROFILE_UPDATED]:
    "Institution profile was updated.",
  [AUDIT_ACTIONS.ACCOUNT_EXPECTATIONS_UPDATED]:
    "Parent and student account expectations were updated.",
  [AUDIT_ACTIONS.TENANT_BRANDING_UPDATED]:
    "School branding configuration was updated.",
  [AUDIT_ACTIONS.ACADEMIC_STRUCTURE_CREATED]:
    "Academic structure record was created.",
  [AUDIT_ACTIONS.ACADEMIC_STRUCTURE_UPDATED]:
    "Academic structure record was updated.",
  [AUDIT_ACTIONS.ACADEMIC_STRUCTURE_STATUS_CHANGED]:
    "Academic structure record status was changed.",
  [AUDIT_ACTIONS.ACCESS_REQUEST_SUBMITTED]: "Access request was submitted.",
  [AUDIT_ACTIONS.ACCESS_REQUEST_STATUS_UPDATED]:
    "Access request status was updated.",
  [AUDIT_ACTIONS.AUDIT_RECORDED]: "Audit event was recorded.",
  [AUDIT_ACTIONS.ASSISTANT_TOOL_INVOKED]:
    "The school assistant looked something up on behalf of a user.",
  [AUDIT_ACTIONS.ASSISTANT_SETTING_UPDATED]:
    "The school assistant was switched on or off for the school.",
  [AUDIT_ACTIONS.RECORDS_STUDENT_CREATED]: "Student record was created.",
  [AUDIT_ACTIONS.RECORDS_STUDENT_UPDATED]: "Student record was updated.",
  [AUDIT_ACTIONS.RECORDS_STUDENT_STATUS_CHANGED]:
    "Student record status was changed.",
  [AUDIT_ACTIONS.RECORDS_GUARDIAN_CREATED]: "Guardian record was created.",
  [AUDIT_ACTIONS.RECORDS_GUARDIAN_UPDATED]: "Guardian record was updated.",
  [AUDIT_ACTIONS.RECORDS_GUARDIAN_STATUS_CHANGED]:
    "Guardian record status was changed.",
  [AUDIT_ACTIONS.RECORDS_GUARDIAN_LINK_CREATED]:
    "Student-guardian link was created.",
  [AUDIT_ACTIONS.RECORDS_GUARDIAN_LINK_REMOVED]:
    "Student-guardian link was removed.",
  [AUDIT_ACTIONS.RECORDS_STAFF_CREATED]: "Staff employment record was created.",
  [AUDIT_ACTIONS.RECORDS_STAFF_UPDATED]: "Staff employment record was updated.",
  [AUDIT_ACTIONS.RECORDS_STAFF_STATUS_CHANGED]:
    "Staff employment record status was changed.",
  [AUDIT_ACTIONS.RECORDS_PROSPECT_CREATED]: "Prospect record was created.",
  [AUDIT_ACTIONS.RECORDS_PROSPECT_UPDATED]: "Prospect record was updated.",
  [AUDIT_ACTIONS.RECORDS_PROSPECT_STATUS_CHANGED]:
    "Prospect record status was changed.",
  [AUDIT_ACTIONS.MEMBERSHIP_BULK_IMPORT_STARTED]:
    "A staff bulk-import job was queued.",
  [AUDIT_ACTIONS.MEMBERSHIP_BULK_IMPORT_COMPLETED]:
    "A staff bulk-import job finished processing.",
  [AUDIT_ACTIONS.MEMBERSHIP_BULK_IMPORT_CANCELLED]:
    "A staff bulk-import job was cancelled before it finished.",
  [AUDIT_ACTIONS.MEMBERSHIP_BULK_IMPORT_RETRIED]:
    "A staff bulk-import job's previously-failed rows were queued for retry.",
  [AUDIT_ACTIONS.RECORDS_STUDENT_BULK_IMPORT_STARTED]:
    "A student bulk-import job was queued.",
  [AUDIT_ACTIONS.RECORDS_STUDENT_BULK_IMPORT_COMPLETED]:
    "A student bulk-import job finished processing.",
  [AUDIT_ACTIONS.RECORDS_STUDENT_BULK_IMPORT_CANCELLED]:
    "A student bulk-import job was cancelled before it finished.",
  [AUDIT_ACTIONS.RECORDS_STUDENT_BULK_IMPORT_RETRIED]:
    "A student bulk-import job's previously-failed rows were queued for retry.",
  [AUDIT_ACTIONS.ADMISSIONS_REQUIREMENTS_CREATED]:
    "Admissions application requirement was created.",
  [AUDIT_ACTIONS.ADMISSIONS_REQUIREMENTS_UPDATED]:
    "Admissions application requirement was updated.",
  [AUDIT_ACTIONS.ADMISSIONS_REQUIREMENTS_STATUS_CHANGED]:
    "Admissions application requirement status was changed.",
  [AUDIT_ACTIONS.ADMISSIONS_REQUIREMENTS_COPIED]:
    "Admissions application requirements were copied.",
  [AUDIT_ACTIONS.ADMISSIONS_REQUIREMENTS_INITIALIZED]:
    "Admissions application requirements were initialized.",
  [AUDIT_ACTIONS.ADMISSION_PERIOD_CREATED]: "Admission period was created.",
  [AUDIT_ACTIONS.ADMISSION_PERIOD_UPDATED]: "Admission period was updated.",
  [AUDIT_ACTIONS.ADMISSION_PERIOD_ARCHIVED]: "Admission period was archived.",
  [AUDIT_ACTIONS.ACCOUNT_PASSWORD_RESET]:
    "An account's login password was reset (or a reset link was sent), initiated by an administrator.",
  [AUDIT_ACTIONS.ACCOUNT_EMAIL_CHANGED]:
    "An account's login email was changed by an administrator.",
  [AUDIT_ACTIONS.ACCOUNT_ACCESS_REVOKED]:
    "Account access was revoked by an administrator.",
  [AUDIT_ACTIONS.ACCOUNT_ACCESS_RESTORED]:
    "Account access was restored by an administrator.",
  [AUDIT_ACTIONS.ACCOUNT_REMOVED]:
    "A student's login account was permanently removed by an administrator.",
  [AUDIT_ACTIONS.ROLE_TEMPLATE_CHANGE_PROPOSED]:
    "A custom role template change was proposed and is pending a second School Administrator's approval.",
  [AUDIT_ACTIONS.ROLE_TEMPLATE_CHANGE_APPROVED]:
    "A proposed role template change was approved.",
  [AUDIT_ACTIONS.ROLE_TEMPLATE_CHANGE_REJECTED]:
    "A proposed role template change was rejected.",
};

export function describeAuditEvent(
  action: AuditAction | string,
  fallback?: string,
) {
  return (
    AUDIT_DESCRIPTIONS[action as AuditAction] ??
    fallback ??
    "Audit event recorded."
  );
}
