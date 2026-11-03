import test from "node:test";
import assert from "node:assert/strict";

// Rework phase 1: the tenant nav moved from a sidebar to a top bar
// (tenant-nav-groups.ts buildTenantNav). These tests exercise the real
// function instead of matching its source text, and carry over every gating
// rule the old sidebar's source-snapshot tests asserted.
const { buildTenantNav, buildTenantNavGroups } =
  await import("../../src/components/app-shell/tenant-nav-groups.ts");

const ALL_MODULES = [
  "records",
  "admissions",
  "finance",
  "examinations",
  "attendance",
  "email_broadcasting",
  "custom_role_templates",
];

function labels(items) {
  return items.map((item) => item.label);
}

function nav(role, permissions, modules = ALL_MODULES) {
  return buildTenantNav("north", modules, role, permissions);
}

test("Today is always the first section and points at the tenant root", () => {
  for (const role of [
    "school_administrator",
    "teacher",
    "student",
    "parent_guardian",
    null,
  ]) {
    const result = nav(role, []);
    assert.equal(result.primary[0].label, "Today");
    assert.equal(result.primary[0].href, "/north");
  }
});

test("module sections need the module on AND an entry permission", () => {
  const withPermission = nav("teacher", ["finance.balances.read"]);
  assert.ok(labels(withPermission.primary).includes("Ledger"));

  const moduleOff = nav("teacher", ["finance.balances.read"], ["records"]);
  assert.ok(!labels(moduleOff.primary).includes("Ledger"));

  const noPermission = nav("school_administrator", []);
  assert.deepEqual(labels(noPermission.primary), ["Today"]);
});

test("sections keep their routes under the new names", () => {
  const result = nav("school_administrator", [
    "records.student.read",
    "admissions.periods.read",
    "examinations.assessment.read",
    "finance.fees.read",
    "attendance.record.read",
    "broadcast_credits.view",
  ]);
  const hrefs = Object.fromEntries(
    [...result.primary, ...result.more].map((item) => [item.label, item.href]),
  );
  assert.equal(hrefs.People, "/north/records");
  assert.equal(hrefs.Intake, "/north/admissions");
  assert.equal(hrefs.Assessments, "/north/examinations");
  assert.equal(hrefs.Ledger, "/north/finance");
  assert.equal(hrefs.Registers, "/north/attendance");
  assert.equal(hrefs.Messages, "/north/broadcasts");
  assert.deepEqual(labels(result.more), ["Registers", "Messages"]);
});

test("admissions.exam.manage alone opens Intake only when Examinations is on", () => {
  const on = nav("teacher", ["admissions.exam.manage"]);
  assert.ok(labels(on.primary).includes("Intake"));
  const off = nav(
    "teacher",
    ["admissions.exam.manage"],
    ALL_MODULES.filter((slug) => slug !== "examinations"),
  );
  assert.ok(!labels(off.primary).includes("Intake"));
});

test("School profile is gated on the literal school_administrator role, not isAdmin", () => {
  assert.ok(
    labels(nav("school_administrator", []).setup).includes("School profile"),
  );
  assert.ok(
    !labels(nav("ict_administrator", []).setup).includes("School profile"),
  );
  assert.ok(
    !labels(nav("platform_super_admin", []).setup).includes("School profile"),
  );
});

test("setup pages open for admins or for the page's own permission", () => {
  const teacher = (codes) => labels(nav("teacher", codes).setup);
  assert.ok(
    teacher(["academic_structure.read"]).includes("Calendar and classes"),
  );
  assert.ok(teacher(["tenant_branding.manage"]).includes("Branding"));
  assert.ok(
    teacher(["role_template_permission.read"]).includes("Roles and access"),
  );
  assert.ok(teacher(["audit.read"]).includes("Activity"));
  assert.deepEqual(teacher([]), []);

  const ict = labels(nav("ict_administrator", []).setup);
  assert.deepEqual(ict, [
    "Calendar and classes",
    "Branding",
    "Roles and access",
    "Activity",
  ]);
});

test("custom_role.manage opens Roles and access only with the custom roles module", () => {
  assert.ok(
    labels(nav("teacher", ["custom_role.manage"]).setup).includes(
      "Roles and access",
    ),
  );
  assert.ok(
    !labels(
      nav(
        "teacher",
        ["custom_role.manage"],
        ALL_MODULES.filter((slug) => slug !== "custom_role_templates"),
      ).setup,
    ).includes("Roles and access"),
  );
});

test("Approvals is palette-only and mirrors the approvals page's own gate", () => {
  assert.deepEqual(
    labels(nav("hod", ["examinations.assessment.approve"]).hidden),
    ["Approvals"],
  );
  assert.deepEqual(labels(nav("teacher", ["custom_role.manage"]).hidden), [
    "Approvals",
  ]);
  assert.deepEqual(
    labels(nav("teacher", ["examinations.assessment.read"]).hidden),
    [],
  );
});

test("students get their own sections, gated on module activation only", () => {
  const student = nav("student", []);
  assert.deepEqual(labels(student.primary), [
    "Today",
    "Assessments",
    "Results",
    "Fees",
  ]);
  assert.equal(student.primary[1].href, "/north/examinations/my-assessments");
  assert.equal(student.primary[2].href, "/north/examinations/results");
  assert.equal(student.primary[3].href, "/north/my-fees");
  assert.deepEqual(student.setup, []);

  const noModules = nav("student", [], []);
  assert.deepEqual(labels(noModules.primary), ["Today"]);
});

test("families get fees and attendance, gated on module activation only", () => {
  const family = nav("parent_guardian", []);
  assert.deepEqual(labels(family.primary), ["Today", "Fees", "Attendance"]);
  assert.equal(family.primary[2].href, "/north/my-attendance");
  const noAttendance = nav(
    "parent_guardian",
    [],
    ALL_MODULES.filter((slug) => slug !== "attendance"),
  );
  assert.deepEqual(labels(noAttendance.primary), ["Today", "Fees"]);
});

test("every role can reach its own sign-in history", () => {
  for (const role of [
    "school_administrator",
    "teacher",
    "student",
    "parent_guardian",
  ]) {
    assert.ok(
      nav(role, []).personal.some(
        (item) => item.href === "/north/login-history",
      ),
    );
  }
});

test("the phone drawer and palette groups contain every reachable entry once", () => {
  const groups = buildTenantNavGroups(
    "north",
    ALL_MODULES,
    "school_administrator",
    [
      "records.student.read",
      "finance.fees.read",
      "audit.read",
      "custom_role.manage",
    ],
  );
  const hrefs = groups.flatMap((group) => group.items.map((item) => item.href));
  assert.equal(new Set(hrefs).size, hrefs.length);
  assert.ok(hrefs.includes("/north/approvals"));
  assert.ok(hrefs.includes("/north/audits"));
  assert.ok(hrefs.includes("/north/login-history"));
});

test("Messages (email broadcasting) is gated on broadcast_credits.view", () => {
  assert.ok(
    labels(nav("teacher", ["broadcast_credits.view"]).more).includes(
      "Messages",
    ),
  );
  assert.ok(!labels(nav("school_administrator", []).more).includes("Messages"));
});
