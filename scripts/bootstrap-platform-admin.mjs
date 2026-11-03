#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const ENV_FILES = [".env.local", ".env"];
const DEFAULT_EMAIL = "superadmin@example.test";
const PLATFORM_TENANT_SLUG = "platform";
const PLATFORM_TENANT_NAME = "Platform";
const ROLE_TEMPLATE_SLUG = "platform_super_admin";
const ALLOWED_BOOTSTRAP_TARGETS = new Set(["development", "staging"]);

function loadEnvFiles() {
  for (const file of ENV_FILES) {
    if (!existsSync(file)) {
      continue;
    }

    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) {
        continue;
      }

      const [rawKey, ...rawValueParts] = trimmed.split("=");
      const key = rawKey.trim();
      const value = rawValueParts
        .join("=")
        .trim()
        .replace(/^['"]|['"]$/g, "");

      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

function fail(message) {
  console.error(`Platform admin bootstrap failed: ${message}`);
  process.exit(1);
}

function bootstrapEnvironment() {
  return process.env.PLATFORM_ADMIN_BOOTSTRAP_ENV;
}

function assertDevelopmentOrStagingOnly() {
  const target = bootstrapEnvironment();

  if (process.env.NODE_ENV === "production") {
    fail("refusing to run when NODE_ENV=production.");
  }

  if (process.env.VERCEL_ENV === "production") {
    fail("refusing to run when VERCEL_ENV=production.");
  }

  if (!target) {
    fail(
      "PLATFORM_ADMIN_BOOTSTRAP_ENV is required and must be development or staging.",
    );
  }

  if (!ALLOWED_BOOTSTRAP_TARGETS.has(target)) {
    fail("PLATFORM_ADMIN_BOOTSTRAP_ENV must be development or staging.");
  }
}

function assertUsablePassword(password) {
  const lower = password.toLowerCase();
  const placeholderTokens = [
    "placeholder",
    "replace",
    "password",
    "changeme",
    "example",
    "local-dev-password",
    "development-or-staging-password",
  ];

  if (!password) {
    fail("PLATFORM_ADMIN_PASSWORD is required.");
  }

  if (password.length < 12) {
    fail("PLATFORM_ADMIN_PASSWORD must be at least 12 characters.");
  }

  if (placeholderTokens.some((token) => lower.includes(token))) {
    fail("PLATFORM_ADMIN_PASSWORD must not be a placeholder value.");
  }
}

function adminClient() {
  loadEnvFiles();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
  const email = process.env.PLATFORM_ADMIN_EMAIL || DEFAULT_EMAIL;
  const password = process.env.PLATFORM_ADMIN_PASSWORD || "";

  if (!supabaseUrl) {
    fail("NEXT_PUBLIC_SUPABASE_URL is required.");
  }

  if (!serviceRoleKey) {
    fail(
      "SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY service-role value is required.",
    );
  }

  assertDevelopmentOrStagingOnly();
  assertUsablePassword(password);

  return {
    email,
    password,
    supabase: createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }),
  };
}

async function findAuthUserByEmail(supabase, email) {
  let page = 1;

  while (page <= 20) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage: 100,
    });

    if (error) {
      throw new Error(`Unable to list Auth users: ${error.message}`);
    }

    const user = data.users.find(
      (candidate) => candidate.email?.toLowerCase() === email.toLowerCase(),
    );

    if (user) {
      return user;
    }

    if (data.users.length < 100) {
      return null;
    }

    page += 1;
  }

  throw new Error("Unable to find Auth user within the pagination limit.");
}

async function ensureAuthUser(supabase, email, password) {
  const existingUser = await findAuthUserByEmail(supabase, email);

  if (existingUser) {
    const { data, error } = await supabase.auth.admin.updateUserById(
      existingUser.id,
      {
        password,
        email_confirm: true,
        user_metadata: {
          platform_admin_bootstrap: true,
          bootstrap_environment: bootstrapEnvironment(),
        },
      },
    );

    if (error) {
      throw new Error(`Unable to update Auth user: ${error.message}`);
    }

    return data.user;
  }

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      platform_admin_bootstrap: true,
      bootstrap_environment: bootstrapEnvironment(),
    },
  });

  if (error || !data.user) {
    throw new Error(`Unable to create Auth user: ${error?.message}`);
  }

  return data.user;
}

async function ensurePlatformTenant(supabase) {
  const { data, error } = await supabase
    .from("tenants")
    .upsert(
      {
        slug: PLATFORM_TENANT_SLUG,
        display_name: PLATFORM_TENANT_NAME,
        legal_name: PLATFORM_TENANT_NAME,
        tenant_type: "platform",
        status: "active",
        subscription_status: "active",
        metadata: {
          platform_admin_bootstrap: true,
          bootstrap_environment: bootstrapEnvironment(),
        },
      },
      { onConflict: "slug" },
    )
    .select("id, slug, tenant_type, status")
    .single();

  if (error || !data) {
    throw new Error(`Unable to upsert platform tenant: ${error?.message}`);
  }

  return data;
}

async function getPlatformRoleTemplate(supabase) {
  const { data, error } = await supabase
    .from("role_templates")
    .select("id, slug")
    .eq("slug", ROLE_TEMPLATE_SLUG)
    .single();

  if (error || !data) {
    throw new Error(
      "Unable to find platform_super_admin role template. Apply migrations and seed catalog before bootstrapping.",
    );
  }

  return data;
}

async function ensureUserProfile(supabase, authUser, email) {
  const { data, error } = await supabase
    .from("user_profiles")
    .upsert(
      {
        auth_user_id: authUser.id,
        email,
        display_name: "Platform Super Admin",
        first_name: "Platform",
        last_name: "Admin",
        status: "active",
        metadata: {
          platform_admin_bootstrap: true,
          bootstrap_environment: bootstrapEnvironment(),
        },
      },
      { onConflict: "auth_user_id" },
    )
    .select("id, auth_user_id, email, status")
    .single();

  if (error || !data) {
    throw new Error(`Unable to upsert user profile: ${error?.message}`);
  }

  return data;
}

async function ensurePlatformMembership(
  supabase,
  tenant,
  profile,
  roleTemplate,
  email,
) {
  // The unique index on (tenant_id, user_profile_id, role_template_id) is
  // partial (WHERE deleted_at IS NULL), which PostgREST's onConflict cannot
  // target, so look the row up first and insert only when it is missing.
  const columns = "id, status, tenant_id, user_profile_id, role_template_id";
  const membershipValues = {
    tenant_id: tenant.id,
    user_profile_id: profile.id,
    role_template_id: roleTemplate.id,
    status: "active",
    invitation_email: email,
    invitation_status: "accepted",
    activated_at: new Date().toISOString(),
    scope: {},
    metadata: {
      platform_admin_bootstrap: true,
      bootstrap_environment: bootstrapEnvironment(),
    },
  };

  const existing = await supabase
    .from("memberships")
    .select(columns)
    .eq("tenant_id", tenant.id)
    .eq("user_profile_id", profile.id)
    .eq("role_template_id", roleTemplate.id)
    .is("deleted_at", null)
    .maybeSingle();

  const { data, error } = existing.data
    ? await supabase
        .from("memberships")
        .update(membershipValues)
        .eq("id", existing.data.id)
        .select(columns)
        .single()
    : await supabase
        .from("memberships")
        .insert(membershipValues)
        .select(columns)
        .single();

  if (error || !data) {
    throw new Error(`Unable to upsert Platform membership: ${error?.message}`);
  }

  return data;
}

async function main() {
  const { email, password, supabase } = adminClient();

  const authUser = await ensureAuthUser(supabase, email, password);
  const tenant = await ensurePlatformTenant(supabase);
  const roleTemplate = await getPlatformRoleTemplate(supabase);
  const profile = await ensureUserProfile(supabase, authUser, email);
  const membership = await ensurePlatformMembership(
    supabase,
    tenant,
    profile,
    roleTemplate,
    email,
  );

  console.log("Platform admin bootstrap complete.");
  console.log(`Bootstrap environment: ${bootstrapEnvironment()}`);
  console.log(`Email: ${email}`);
  console.log(`Platform tenant: ${tenant.slug} (${tenant.tenant_type})`);
  console.log(`Profile: ${profile.id}`);
  console.log(`Membership: ${membership.id} (${membership.status})`);
  console.log("Open /sign-in, then go to /platform/access-requests.");
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : "Unknown bootstrap failure.");
});
