// No "use client" — pure nav data construction, safe to call from Server Components.
import type { LucideIcon } from "lucide-react";
import {
  Banknote,
  BookOpen,
  CalendarCheck,
  CalendarRange,
  ClipboardCheck,
  FileText,
  History,
  Inbox,
  ListChecks,
  Mail,
  MessageCircle,
  Palette,
  Settings,
  Shield,
  Sun,
  Users,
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

// Rework phase 1: the sidebar of modules is replaced by a top bar. The nav
// is split by where each entry lives in that bar, not by "core / config /
// operations" as before:
//   primary  - the sections in the bar itself (Today, People, Intake, ...)
//   more     - sections behind the "More" menu (Registers, Messages)
//   setup    - the school menu (profile, calendar, branding, roles, activity)
//   personal - the account menu (sign-in history)
//   hidden   - reachable from the command palette only (Approvals, which
//              Today now surfaces item by item)
// The permission gates are unchanged from the sidebar they replace.
export type TenantNav = {
  primary: TenantNavItem[];
  more: TenantNavItem[];
  setup: TenantNavItem[];
  personal: TenantNavItem[];
  hidden: TenantNavItem[];
};

const ADMIN_ROLE_SLUGS = new Set([
  "school_administrator",
  "ict_administrator",
  "platform_super_admin",
]);

// A section shows only when the tenant has the module on AND the viewer holds
// at least one permission the section's own landing page accepts, so the
// link and the page's gate never disagree.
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
  if (!entryPermissions) {
    return true;
  }
  return entryPermissions.some((code) => {
    if (!permissionCodes.includes(code)) {
      return false;
    }
    // Entrance exams need Examinations on as well (resolve_admissions_exam_
    // actor), so this permission alone cannot open Intake without it.
    if (code === "admissions.exam.manage") {
      return activeModuleSlugs.includes("examinations");
    }
    return true;
  });
}

export function buildTenantNav(
  tenantSlug: string,
  activeModuleSlugs: string[],
  roleTemplateSlug: string | null,
  permissionCodes: string[],
): TenantNav {
  const base = `/${tenantSlug}`;
  const moduleOn = (slug: string) => activeModuleSlugs.includes(slug);
  const gated = (item: TenantNavItem & { moduleSlug: string }) =>
    moduleOn(item.moduleSlug) &&
    hasModuleEntryPermission(
      item.moduleSlug,
      permissionCodes,
      activeModuleSlugs,
    );

  const today: TenantNavItem = { label: "Today", href: base, icon: Sun };

  // Students and families hold no staff permissions; their sections are
  // their own work, not the school's modules.
  if (roleTemplateSlug === "student") {
    return {
      primary: [
        today,
        ...(moduleOn("examinations")
          ? [
              {
                label: "Assessments",
                href: `${base}/examinations/my-assessments`,
                icon: ListChecks,
              },
              {
                label: "Results",
                href: `${base}/examinations/results`,
                icon: BookOpen,
              },
            ]
          : []),
        ...(moduleOn("finance")
          ? [{ label: "Fees", href: `${base}/my-fees`, icon: Banknote }]
          : []),
      ],
      more: [],
      setup: [],
      personal: [
        {
          label: "Sign-in history",
          href: `${base}/login-history`,
          icon: History,
        },
      ],
      hidden: [],
    };
  }

  if (roleTemplateSlug === "parent_guardian") {
    return {
      primary: [
        today,
        ...(moduleOn("finance")
          ? [{ label: "Fees", href: `${base}/my-fees`, icon: Banknote }]
          : []),
        ...(moduleOn("attendance")
          ? [
              {
                label: "Attendance",
                href: `${base}/my-attendance`,
                icon: CalendarCheck,
              },
            ]
          : []),
      ],
      more: [],
      setup: [],
      personal: [
        {
          label: "Sign-in history",
          href: `${base}/login-history`,
          icon: History,
        },
      ],
      hidden: [],
    };
  }

  const isAdmin =
    roleTemplateSlug !== null && ADMIN_ROLE_SLUGS.has(roleTemplateSlug);

  const primary: TenantNavItem[] = [
    today,
    ...[
      {
        label: "People",
        href: `${base}/records`,
        icon: Users,
        moduleSlug: "records",
      },
      {
        label: "Intake",
        href: `${base}/admissions`,
        icon: FileText,
        moduleSlug: "admissions",
      },
      {
        label: "Assessments",
        href: `${base}/examinations`,
        icon: BookOpen,
        moduleSlug: "examinations",
      },
      {
        label: "Ledger",
        href: `${base}/finance`,
        icon: Banknote,
        moduleSlug: "finance",
      },
    ].filter(gated),
  ];

  const more: TenantNavItem[] = [
    {
      label: "Registers",
      href: `${base}/attendance`,
      icon: CalendarCheck,
      moduleSlug: "attendance",
    },
    {
      label: "Messages",
      href: `${base}/broadcasts`,
      icon: Mail,
      moduleSlug: "email_broadcasting",
    },
  ].filter(gated);

  const setup: TenantNavItem[] = [
    // settings/page.tsx gates on the literal school_administrator role.
    ...(roleTemplateSlug === "school_administrator"
      ? [{ label: "School profile", href: `${base}/settings`, icon: Settings }]
      : []),
    ...(isAdmin ||
    permissionCodes.some((code) =>
      ["academic_structure.read", "academic_structure.manage"].includes(code),
    )
      ? [
          {
            label: "Calendar and classes",
            href: `${base}/academic-structure`,
            icon: CalendarRange,
          },
        ]
      : []),
    ...(isAdmin || permissionCodes.includes("tenant_branding.manage")
      ? [{ label: "Branding", href: `${base}/branding`, icon: Palette }]
      : []),
    ...(isAdmin ||
    permissionCodes.some((code) =>
      [
        "role_template_permission.read",
        "role_template_permission.manage",
      ].includes(code),
    ) ||
    (moduleOn("custom_role_templates") &&
      permissionCodes.includes("custom_role.manage"))
      ? [
          {
            label: "Roles and access",
            href: `${base}/permissions`,
            icon: Shield,
          },
        ]
      : []),
    // assistant/page.tsx gates on school_administrator or this permission.
    ...(roleTemplateSlug === "school_administrator" ||
    permissionCodes.includes("institution_profile.manage")
      ? [{ label: "Assistant", href: `${base}/assistant`, icon: MessageCircle }]
      : []),
    ...(isAdmin || permissionCodes.includes("audit.read")
      ? [{ label: "Activity", href: `${base}/audits`, icon: ClipboardCheck }]
      : []),
  ];

  // Approvals spans two modules and an HOD (not an admin) can hold one of
  // them; the page's own gate is mirrored exactly.
  const hidden: TenantNavItem[] =
    (moduleOn("custom_role_templates") &&
      permissionCodes.includes("custom_role.manage")) ||
    (moduleOn("examinations") &&
      permissionCodes.includes("examinations.assessment.approve"))
      ? [{ label: "Approvals", href: `${base}/approvals`, icon: Inbox }]
      : [];

  return {
    primary,
    more,
    setup,
    personal: [
      {
        label: "Sign-in history",
        href: `${base}/login-history`,
        icon: History,
      },
    ],
    hidden,
  };
}

// Flattened for the phone drawer and the command palette.
export function buildTenantNavGroups(
  tenantSlug: string,
  activeModuleSlugs: string[],
  roleTemplateSlug: string | null,
  permissionCodes: string[],
): TenantNavGroup[] {
  const nav = buildTenantNav(
    tenantSlug,
    activeModuleSlugs,
    roleTemplateSlug,
    permissionCodes,
  );
  const groups: TenantNavGroup[] = [{ items: [...nav.primary, ...nav.more] }];
  if (nav.setup.length > 0) groups.push({ label: "Setup", items: nav.setup });
  groups.push({ label: "You", items: [...nav.personal, ...nav.hidden] });
  return groups;
}
