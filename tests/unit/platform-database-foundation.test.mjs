import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

const root = process.cwd();

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

function assertFile(relativePath) {
  assert.equal(
    existsSync(path.join(root, relativePath)),
    true,
    `Missing ${relativePath}`,
  );
}

test("platform migration defines required foundation tables and RLS", () => {
  const migrationPath = "supabase/migrations/000001_platform_foundation.sql";
  assertFile(migrationPath);

  const sql = read(migrationPath);
  const requiredTables = [
    "user_profiles",
    "tenants",
    "memberships",
    "role_templates",
    "permissions",
    "role_template_permissions",
    "modules",
    "tenant_modules",
    "access_requests",
    "audit_events",
  ];

  for (const table of requiredTables) {
    assert.match(
      sql,
      new RegExp(`create table public\\.${table}\\b`, "i"),
      `Missing ${table}`,
    );
  }

  for (const table of ["memberships", "tenant_modules"]) {
    assert.match(
      sql,
      new RegExp(
        `create table public\\.${table}[\\s\\S]*tenant_id uuid not null`,
        "i",
      ),
      `${table} must be tenant-owned`,
    );
  }

  for (const table of [
    "user_profiles",
    "tenants",
    "memberships",
    "role_templates",
    "permissions",
    "role_template_permissions",
    "modules",
    "tenant_modules",
    "access_requests",
    "audit_events",
  ]) {
    assert.match(
      sql,
      new RegExp(
        `alter table public\\.${table}\\s+enable row level security`,
        "i",
      ),
      `${table} must have RLS enabled`,
    );
  }

  assert.match(sql, /create or replace function public\.set_updated_at/i);
  assert.match(
    sql,
    /create or replace function public\.is_active_member_of_tenant/i,
  );
  assert.match(sql, /idx_memberships_tenant_id/i);
  assert.match(sql, /idx_tenant_modules_tenant_id/i);
  assert.match(sql, /idx_audit_events_tenant_id_occurred_at/i);
});

test("platform seeds are deterministic and cover role, permission, and module catalogs", () => {
  const seedPath = "supabase/seeds/001_platform_catalog.sql";
  assertFile(seedPath);

  const sql = read(seedPath);
  const roleSlugs = [
    "platform_super_admin",
    "school_administrator",
    "ict_administrator",
    "hod",
    "teacher",
    "accountant",
    "admissions_officer",
    "guidance_counselor",
    "parent_guardian",
    "student",
  ];

  for (const slug of roleSlugs) {
    assert.match(
      sql,
      new RegExp(`'${slug}'`, "i"),
      `Missing role template ${slug}`,
    );
  }

  for (const moduleSlug of [
    "platform",
    "records",
    "admissions",
    "finance",
    "examinations",
  ]) {
    assert.match(
      sql,
      new RegExp(`'${moduleSlug}'`, "i"),
      `Missing module ${moduleSlug}`,
    );
  }

  for (const permission of [
    "tenant.manage",
    "membership.manage",
    "role_template_permission.manage",
    "module_activation.manage",
    "access_request.manage",
    "audit.read",
  ]) {
    assert.match(
      sql,
      new RegExp(`'${permission}'`, "i"),
      `Missing permission ${permission}`,
    );
  }

  assert.match(sql, /on conflict/i, "Seed file must be idempotent");
  assert.doesNotMatch(sql, /students|payments|assessments|question_banks/i);
});

test("database verification SQL files cover schema, seed idempotency, and tenant isolation", () => {
  const testFiles = [
    "supabase/tests/platform_schema_smoke.sql",
    "supabase/tests/seed_idempotency.sql",
    "supabase/tests/rls_tenant_isolation.sql",
    "supabase/tests/tenant_module_activation_controls.sql",
  ];

  for (const file of testFiles) {
    assertFile(file);
    const sql = read(file);

    assert.match(
      sql,
      /select\s+plan\s*\(/i,
      `${file} should declare a pgTAP plan`,
    );
    assert.match(
      sql,
      /select\s+\*\s+from\s+finish\s*\(\s*\)/i,
      `${file} should finish with pgTAP`,
    );
    assert.match(
      sql,
      /\b(ok|is|has_table|has_column|col_type_is|col_not_null)\s*\(/i,
      `${file} should use pgTAP assertions`,
    );
    assert.doesNotMatch(
      sql,
      /do\s+\$\$/i,
      `${file} should not be a plain DO block`,
    );
    assert.doesNotMatch(
      sql,
      /raise\s+exception/i,
      `${file} should use pgTAP assertions instead of exceptions`,
    );
  }

  assert.match(
    read("supabase/tests/rls_tenant_isolation.sql"),
    /set local role authenticated/i,
  );
});
