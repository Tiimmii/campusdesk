// No "use client" — pure nav data construction, safe to call from Server Components.
import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  GraduationCap,
  Palette,
  Shield,
  Settings,
  Users,
  FileText,
  Banknote,
  BookOpen,
  Bell,
  ClipboardCheck,
  CalendarCheck,
  History,
  ListChecks,
  Mail,
  Inbox,
} from "lucide-react";

export type TenantNavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  moduleSlug?: string;
};

export type TenantNavGroup = {
  label?: string;
  items: TenantNavItem[];
};

const ADMIN_ROLE_SLUGS = new Set([
  "school_administrator",
  "ict_administrator",
  "platform_super_admin",
]);

// User-reported bug: a staff member with zero Finance permissions could
// still see "Finance" in the sidebar (only module-activation was checked),
// landing on that route's own <TenantAccessUnavailable /> dead end when
// clicked. Every module's own landing page already derives an "holds any
// permission relevant to this module at all" gate independently
// (finance/page.tsx's deriveFinanceAccess, records/admissions/examinations'
// own page-level checks) - mirrored here exactly (same permission codes,
// same "any" semantics) so the nav link and the page's own gate can never
// diverge. A module the tenant hasn't activated still never shows
// regardless of permissions (existing activeModuleSlugs filter, unchanged).
const MODULE_ENTRY_PERMISSIONS: Record<string, string[]> = {
  records: [
    "records.student.read",
    "records.student.manage",
    "records.guardian.read",
    "records.guardian.manage",
    "records.staff.read",
    "records.staff.manage",
    "membership.read",
    "membership.manage",
    "records.prospect.read",
    "records.prospect.manage",
  ],
  admissions: [
    "admissions.requirements.read",
    "admissions.requirements.manage",
    "admissions.periods.read",
    "admissions.periods.manage",
    "records.prospect.read",
    "admissions.exam.manage",
  ],
  finance: [
    "finance.fees.read",
    "finance.fees.manage",
    "finance.balances.read",
    "finance.reports.read",
    "finance.subaccount.manage",
  ],
  examinations: [
    "examinations.question_bank.read",
    "examinations.assessment.read",
  ],
  email_broadcasting: ["broadcast_credits.view"],
  attendance: ["attendance.record.read", "attendance.record.manage"],
};

function hasModuleEntryPermission(
  moduleSlug: string,
  permissionCodes: string[],
  activeModuleSlugs: string[],
) {
  const entryPermissions = MODULE_ENTRY_PERMISSIONS[moduleSlug];
  // A module with no known entry-permission set (e.g. Announcements, not
  // yet built) is left ungated here by design - it never renders anyway
  // since it's never in activeModuleSlugs today.
  if (!entryPermissions) {
    return true;
  }
  return entryPermissions.some((code) => {
    if (!permissionCodes.includes(code)) {
      return false;
    }
    // Bug fix (live user follow-up, 2026-09-05): admissions.exam.manage
    // alone isn't enough to actually use anything on the Admissions page -
    // entrance exams are gated as their own admissions-owned concept
    // requiring BOTH modules active (000091's resolve_admissions_exam_
    // actor; admissions/page.tsx's own canManageExams mirrors this
    // exactly). Without this, a role holding only that permission saw a
    // working-looking "Admissions" nav entry in a tenant where
    // Examinations wasn't active, but the page's own gate would have
    // turned them away.
    if (code === "admissions.exam.manage") {
      return activeModuleSlugs.includes("examinations");
    }
    return true;
  });
}

export function buildTenantNavGroups(
  tenantSlug: string,
  activeModuleSlugs: string[],
  roleTemplateSlug: string | null,
  permissionCodes: string[],
): TenantNavGroup[] {
  const coreItems: TenantNavItem[] = [
    { label: "Dashboard", href: `/${tenantSlug}`, icon: LayoutDashboard },
    // User-requested: a student holds no examinations.* permission (Story
    // 9.5's Resolved Decision 1), so the module-gated "Examinations" item
    // above never shows for them and the dashboard's results card was the
    // only way in - added as its own always-reachable core item instead of
    // trying to fit the student into MODULE_ENTRY_PERMISSIONS' staff-shaped
    // gate. Still respects module activation - no dead link if Examinations
    // is off for this tenant.
    //
    // "My Assessments" (pre-exam: cards of currently-open assessments to
    // start) and "My Results" (post-exam: published outcomes) are
    // deliberately separate items, not tabs on one page - matches the
    // list_student_open_assessments/list_published_assessment_results
    // split already established one level down in the RPC layer.
    // list_student_open_assessments already excludes access_code_only
    // assessments (000125) - a controlled ICT-lab sitting never appears
    // here, by design.
    ...(roleTemplateSlug === "student" &&
    activeModuleSlugs.includes("examinations")
      ? [
          {
            label: "My Assessments",
            href: `/${tenantSlug}/examinations/my-assessments`,
            icon: ListChecks,
          },
          {
            label: "My Results",
            href: `/${tenantSlug}/examinations/results`,
            icon: BookOpen,
          },
        ]
      : []),
    // User-requested: same reasoning as "My Results" above - student and
    // parent_guardian hold no finance.* permission, so the module-gated
    // "Finance" item below never shows for them. /my-fees is a shared
    // route that branches its own content by role (student vs
    // parent_guardian); only the sidebar label differs per role.
    ...(roleTemplateSlug === "student" && activeModuleSlugs.includes("finance")
      ? [{ label: "My Fees", href: `/${tenantSlug}/my-fees`, icon: Banknote }]
      : []),
    ...(roleTemplateSlug === "parent_guardian" &&
    activeModuleSlugs.includes("finance")
      ? [
          {
            label: "Family Fees",
            href: `/${tenantSlug}/my-fees`,
            icon: Banknote,
          },
        ]
      : []),
    // S17-7 (Story 13.7), Subtask 4.4 / Scope Decision 8 - gated on module
    // activation only, NOT the parent_visibility_settings toggle itself
    // (that would need tenant-nav-groups.ts's own synchronous nav-building
    // function to perform a live DB read, out of proportion for one
    // feature's toggle). The nav *label* is always reachable when the
    // module is on; /my-attendance's own page is what enforces the
    // real-time toggle and shows a NotAvailableState when it's off - this
    // is the FIRST attendance story to touch this file, every prior one
    // deliberately didn't (per their own Scope Decisions).
    ...(roleTemplateSlug === "parent_guardian" &&
    activeModuleSlugs.includes("attendance")
      ? [
          {
            label: "Family Attendance",
            href: `/${tenantSlug}/my-attendance`,
            icon: CalendarCheck,
          },
        ]
      : []),
    // User-requested: previously only reachable from the account settings
    // page, moved to its own sidebar-linked route - self-service for every
    // role, with an admin-only "team login activity" section the page
    // itself gates on audit.read (see login-history/page.tsx).
    {
      label: "Login History",
      href: `/${tenantSlug}/login-history`,
      icon: History,
    },
    // Story 12.5 (Unified Approvals Worklist): spans TWO modules
    // (custom_role_templates, examinations), so it doesn't fit configItems'
    // single isAdmin gate below (an hod holds examinations.assessment.
    // approve but isn't in ADMIN_ROLE_SLUGS, and must still see this) or
    // moduleItems' single-moduleSlug MODULE_ENTRY_PERMISSIONS shape -
    // mirrors the approvals page's own exact gate (an OR across both
    // source permissions, each independently module-checked too).
    ...((activeModuleSlugs.includes("custom_role_templates") &&
      permissionCodes.includes("custom_role.manage")) ||
    (activeModuleSlugs.includes("examinations") &&
      permissionCodes.includes("examinations.assessment.approve"))
      ? [
          {
            label: "Approvals",
            href: `/${tenantSlug}/approvals`,
            icon: Inbox,
          },
        ]
      : []),
  ];

  const isAdmin =
    roleTemplateSlug !== null && ADMIN_ROLE_SLUGS.has(roleTemplateSlug);

  // Bug fix (live user report, 2026-09-05): this whole group used to be
  // gated as one unit behind bare isAdmin (role-slug), the exact same
  // class of bug already fixed for Operations items below - a custom role
  // holding real permissions relevant to one of these pages still never
  // saw its nav entry. Each item now ALSO checks its own page's actual
  // permission gate, additively (isAdmin still included, so no existing
  // admin-role visibility regresses) - except Settings, whose own page
  // gate (settings/page.tsx) is a literal `roleTemplateSlug ===
  // "school_administrator"` check with no permission codes at all, so it's
  // mirrored exactly (narrower than isAdmin) rather than widened - an
  // ict_administrator/platform_super_admin previously saw this nav entry
  // (isAdmin included them) but the page always turned them away.
  const configItems: TenantNavItem[] = [
    // Story 9.4: relocated here from the tenant root, which is now the
    // real dashboard - Settings is configuration content (institution
    // profile, account expectations, module/branding/permissions
    // summaries), so it belongs in this group, not at the root.
    ...(roleTemplateSlug === "school_administrator"
      ? [
          {
            label: "Settings",
            href: `/${tenantSlug}/settings`,
            icon: Settings,
          },
        ]
      : []),
    ...(isAdmin ||
    permissionCodes.some((code) =>
      ["academic_structure.read", "academic_structure.manage"].includes(code),
    )
      ? [
          {
            label: "Academic Structure",
            href: `/${tenantSlug}/academic-structure`,
            icon: GraduationCap,
          },
        ]
      : []),
    ...(isAdmin || permissionCodes.includes("tenant_branding.manage")
      ? [{ label: "Branding", href: `/${tenantSlug}/branding`, icon: Palette }]
      : []),
    ...(isAdmin ||
    permissionCodes.some((code) =>
      [
        "role_template_permission.read",
        "role_template_permission.manage",
      ].includes(code),
    ) ||
    (activeModuleSlugs.includes("custom_role_templates") &&
      permissionCodes.includes("custom_role.manage"))
      ? [
          {
            label: "Permissions",
            href: `/${tenantSlug}/permissions`,
            icon: Shield,
          },
        ]
      : []),
  ];

  const moduleItems: TenantNavItem[] = [
    {
      label: "Records",
      href: `/${tenantSlug}/records`,
      icon: Users,
      moduleSlug: "records",
    },
    {
      label: "Admissions",
      href: `/${tenantSlug}/admissions`,
      icon: FileText,
      moduleSlug: "admissions",
    },
    {
      label: "Finance",
      href: `/${tenantSlug}/finance`,
      icon: Banknote,
      moduleSlug: "finance",
    },
    {
      label: "Examinations",
      href: `/${tenantSlug}/examinations`,
      icon: BookOpen,
      moduleSlug: "examinations",
    },
    {
      label: "Attendance",
      href: `/${tenantSlug}/attendance`,
      icon: CalendarCheck,
      moduleSlug: "attendance",
    },
    {
      label: "Announcements",
      href: `/${tenantSlug}/announcements`,
      icon: Bell,
      moduleSlug: "announcements",
    },
    // Story 10.2 (Epic 10, Email Broadcasting) - a distinct capability from
    // the "Announcements" stub directly above (Epic 15, not yet built). Do
    // not merge these two entries or route them through the same page.
    {
      label: "Broadcast Credits",
      href: `/${tenantSlug}/broadcasts`,
      icon: Mail,
      moduleSlug: "email_broadcasting",
    },
  ].filter(
    (item) =>
      item.moduleSlug !== undefined &&
      activeModuleSlugs.includes(item.moduleSlug) &&
      hasModuleEntryPermission(
        item.moduleSlug,
        permissionCodes,
        activeModuleSlugs,
      ),
  );

  // Bug fix (live user report, 2026-09-05): audits/page.tsx's own gate is
  // audit.read alone (an "unlocked" permission, assignable to a custom
  // role via Epic 12) - additive to isAdmin, same reasoning as configItems
  // above.
  const auditItems: TenantNavItem[] =
    isAdmin || permissionCodes.includes("audit.read")
      ? [
          {
            label: "Audits",
            href: `/${tenantSlug}/audits`,
            icon: ClipboardCheck,
          },
        ]
      : [];

  const groups: TenantNavGroup[] = [{ items: coreItems }];

  if (configItems.length > 0) {
    groups.push({ label: "Configuration", items: configItems });
  }

  const operationalItems = [...moduleItems, ...auditItems];
  if (operationalItems.length > 0) {
    groups.push({ label: "Operations", items: operationalItems });
  }

  return groups;
}
