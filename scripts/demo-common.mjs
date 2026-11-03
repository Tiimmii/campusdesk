// Shared by the demo seed scripts (seed-demo-school.mjs, seed-demo-content.mjs).
// Development and demo data only: it uses the service role key.

import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const file of [".env.local", ".env"]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const [k, ...v] = t.split("=");
    if (process.env[k.trim()] === undefined) {
      process.env[k.trim()] = v
        .join("=")
        .trim()
        .replace(/^['"]|['"]$/g, "");
    }
  }
}

export const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
export const ANON = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SERVICE =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

const isLocal = URL_?.includes("127.0.0.1") || URL_?.includes("localhost");
if (!isLocal && process.env.SEED_ALLOW_REMOTE !== "1") {
  console.error(
    "Refusing to seed: NEXT_PUBLIC_SUPABASE_URL is not local.\n" +
      "To seed a hosted demo project on purpose, rerun with SEED_ALLOW_REMOTE=1.",
  );
  process.exit(1);
}

export const SLUG = "northfield-academy";
export const SCHOOL_PASSWORD =
  process.env.SEED_SCHOOL_PASSWORD || "Desk-School-2026!";

// The Platform account is the owner's own and is never created here; the
// seed only needs its profile to record who approved the demo school.
export const PLATFORM_EMAIL = process.env.PLATFORM_ADMIN_EMAIL;

export const opts = {
  auth: { autoRefreshToken: false, persistSession: false },
};
export const svc = createClient(URL_, SERVICE, opts);

export const must = (label, { data, error }) => {
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
};

export async function ensureAuthUser(email) {
  const made = await svc.auth.admin.createUser({
    email,
    password: SCHOOL_PASSWORD,
    email_confirm: true,
  });
  if (!made.error) return made.data.user;
  const list = must(
    "list users",
    await svc.auth.admin.listUsers({ perPage: 1000 }),
  );
  const found = list.users.find((u) => u.email === email);
  if (!found) throw new Error(`auth user ${email}: ${made.error.message}`);
  must(
    "reset password",
    await svc.auth.admin.updateUserById(found.id, {
      password: SCHOOL_PASSWORD,
      email_confirm: true,
    }),
  );
  return found;
}

// A profile plus an active membership in one school, the way an accepted
// invitation leaves them. Returns { profileId, membershipId }.
export async function ensureMember({
  tenantId,
  email,
  first,
  last,
  roleSlug,
  scope = {},
}) {
  const auth = await ensureAuthUser(email);
  const profile = must(
    `${roleSlug} profile`,
    await svc
      .from("user_profiles")
      .upsert(
        {
          auth_user_id: auth.id,
          email,
          display_name: `${first} ${last}`,
          first_name: first,
          last_name: last,
          status: "active",
        },
        { onConflict: "auth_user_id" },
      )
      .select("id")
      .single(),
  );
  const role = must(
    `${roleSlug} role`,
    await svc.from("role_templates").select("id").eq("slug", roleSlug).single(),
  );
  const found = must(
    `${roleSlug} membership lookup`,
    await svc
      .from("memberships")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("user_profile_id", profile.id)
      .eq("role_template_id", role.id)
      .is("deleted_at", null)
      .maybeSingle(),
  );
  if (found) return { profileId: profile.id, membershipId: found.id };
  const membership = must(
    `${roleSlug} membership`,
    await svc
      .from("memberships")
      .insert({
        tenant_id: tenantId,
        user_profile_id: profile.id,
        role_template_id: role.id,
        status: "active",
        invitation_email: email,
        invitation_status: "accepted",
        activated_at: new Date().toISOString(),
        scope,
      })
      .select("id")
      .single(),
  );
  return { profileId: profile.id, membershipId: membership.id };
}

export async function insertAll(table, rows, select) {
  const out = [];
  for (let i = 0; i < rows.length; i += 400) {
    const q = svc.from(table).insert(rows.slice(i, i + 400));
    const { data, error } = await (select ? q.select(select) : q);
    if (error) throw new Error(`${table}: ${error.message}`);
    if (data) out.push(...data);
  }
  return out;
}

// Small deterministic generator so reruns on a fresh database produce the
// same school.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
