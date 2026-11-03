#!/usr/bin/env node

// Development-only demo data. Provisions one school through the same RPC the
// Platform UI uses, activates its administrator, adds a teacher, and fills a
// few modules with sample records. Safe to rerun: it stops if the school
// already exists. Requires the local Supabase stack and a bootstrapped
// Platform admin (npm run bootstrap:platform).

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

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SERVICE =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

if (!URL_?.includes("127.0.0.1") && !URL_?.includes("localhost")) {
  console.error("Refusing to seed: NEXT_PUBLIC_SUPABASE_URL is not local.");
  process.exit(1);
}

const SLUG = "northfield-academy";
const PLATFORM_EMAIL =
  process.env.PLATFORM_ADMIN_EMAIL || "superadmin@campusdesk.test";
const SCHOOL_PASSWORD = process.env.SEED_SCHOOL_PASSWORD || "Desk-School-2026!";
const ADMIN = {
  name: "Adaeze Okonkwo",
  first: "Adaeze",
  last: "Okonkwo",
  email: "admin@northfield.test",
};
const TEACHER = {
  first: "Tunde",
  last: "Bakare",
  email: "teacher@northfield.test",
};

const opts = { auth: { autoRefreshToken: false, persistSession: false } };
const svc = createClient(URL_, SERVICE, opts);

const must = (label, { data, error }) => {
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
};

async function ensureAuthUser(email) {
  const made = await svc.auth.admin.createUser({
    email,
    password: SCHOOL_PASSWORD,
    email_confirm: true,
  });
  if (!made.error) return made.data.user;
  const list = must(
    "list users",
    await svc.auth.admin.listUsers({ perPage: 200 }),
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

const ACCOUNTANT = {
  first: "Ife",
  last: "Adebayo",
  email: "accounts@northfield.test",
};

// record_payment needs a finance-capable role, so payments are entered by an
// accountant account, as they would be in the product.
async function seedPayments(tenantId) {
  const have = must(
    "payments count",
    await svc.from("payments").select("id").eq("tenant_id", tenantId).limit(1),
  );
  if (have.length) return;

  const auth = await ensureAuthUser(ACCOUNTANT.email);
  const profile = must(
    "accountant profile",
    await svc
      .from("user_profiles")
      .upsert(
        {
          auth_user_id: auth.id,
          email: ACCOUNTANT.email,
          display_name: `${ACCOUNTANT.first} ${ACCOUNTANT.last}`,
          first_name: ACCOUNTANT.first,
          last_name: ACCOUNTANT.last,
          status: "active",
        },
        { onConflict: "auth_user_id" },
      )
      .select("id")
      .single(),
  );
  const role = must(
    "accountant role",
    await svc
      .from("role_templates")
      .select("id")
      .eq("slug", "accountant")
      .single(),
  );
  const found = must(
    "accountant membership lookup",
    await svc
      .from("memberships")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("user_profile_id", profile.id)
      .is("deleted_at", null)
      .maybeSingle(),
  );
  if (!found) {
    must(
      "accountant membership",
      await svc.from("memberships").insert({
        tenant_id: tenantId,
        user_profile_id: profile.id,
        role_template_id: role.id,
        status: "active",
        invitation_email: ACCOUNTANT.email,
        invitation_status: "accepted",
        activated_at: new Date().toISOString(),
        scope: {},
      }),
    );
  }

  const client = createClient(URL_, ANON, opts);
  must(
    "accountant sign-in",
    await client.auth.signInWithPassword({
      email: ACCOUNTANT.email,
      password: SCHOOL_PASSWORD,
    }),
  );
  const students = must(
    "students for payments",
    await svc.from("students").select("id").eq("tenant_id", tenantId).limit(6),
  );
  const payCat = must(
    "payment category",
    await svc
      .from("payment_categories")
      .select("id")
      .eq("tenant_id", tenantId)
      .limit(1)
      .single(),
  );
  for (const [i, student] of students.entries()) {
    const res = await client.rpc("record_payment", {
      p_tenant_id: tenantId,
      p_tenant_slug: SLUG,
      p_idempotency_key: crypto.randomUUID(),
      p_payload: {
        student_id: student.id,
        payment_category_id: payCat.id,
        amount: 60000 + i * 10000,
        payment_date: "2026-09-21",
        reference: `DEMO-${1000 + i}`,
        note: "Demo payment",
      },
    });
    if (res.error) console.warn("record_payment skipped:", res.error.message);
  }
}

async function main() {
  const existing = must(
    "tenant lookup",
    await svc.from("tenants").select("id").eq("slug", SLUG).maybeSingle(),
  );
  let tenantId = existing?.id;
  if (!tenantId) {
    const platform = must(
      "platform profile",
      await svc
        .from("user_profiles")
        .select("id")
        .eq("email", PLATFORM_EMAIL)
        .single(),
    );

    const modules = [
      "records",
      "admissions",
      "attendance",
      "finance",
      "examinations",
      "email_broadcasting",
    ];

    const request = must(
      "access request",
      await svc
        .from("access_requests")
        .insert({
          school_name: "Northfield Academy",
          contact_name: ADMIN.name,
          contact_email: ADMIN.email,
          school_type: "Primary and secondary",
          estimated_student_count: 400,
          modules_of_interest: modules,
          status: "approved",
          reviewed_by_profile_id: platform.id,
          reviewed_at: new Date().toISOString(),
          notes: "Demo school for local development.",
        })
        .select("id")
        .single(),
    );

    const prov = must(
      "provision",
      await svc.rpc("provision_school_tenant_from_access_request", {
        p_request_id: request.id,
        p_tenant_display_name: "Northfield Academy",
        p_tenant_legal_name: "Northfield Academy Ltd",
        p_tenant_slug: SLUG,
        p_tenant_status: "active",
        p_subscription_status: "active",
        p_school_type: "Primary and secondary",
        p_country_code: "NG",
        p_time_zone: "Africa/Lagos",
        p_module_slugs: modules,
        p_branding_accent_color: "#1E3A5F",
        p_initial_admin_name: ADMIN.name,
        p_initial_admin_email: ADMIN.email,
        p_initial_admin_phone: null,
        p_actor_profile_id: platform.id,
      }),
    );
    tenantId = (Array.isArray(prov) ? prov[0] : prov).tenant_id;
    console.log("Provisioned tenant", tenantId);
  }

  // Activate the administrator exactly as an invited user would: sign in,
  // then call the activation RPC as that user.
  const adminAuth = await ensureAuthUser(ADMIN.email);
  // The invitation email normally creates the Auth user and links it to the
  // invited profile; do that link directly for local development.
  must(
    "link admin profile",
    await svc
      .from("user_profiles")
      .update({ auth_user_id: adminAuth.id })
      .eq("email", ADMIN.email),
  );
  const adminClient = createClient(URL_, ANON, opts);
  must(
    "admin sign-in",
    await adminClient.auth.signInWithPassword({
      email: ADMIN.email,
      password: SCHOOL_PASSWORD,
    }),
  );
  // Provisioning leaves the invitation as not_sent; activation only accepts
  // a pending one, which is what sending the invitation email sets.
  must(
    "mark invitation pending",
    await svc
      .from("memberships")
      .update({
        invitation_status: "pending",
        invited_at: new Date().toISOString(),
      })
      .eq("tenant_id", tenantId)
      .eq("invitation_email", ADMIN.email)
      .eq("status", "invited"),
  );
  const activation = must(
    "activate admin",
    await adminClient.rpc("activate_initial_admin_membership"),
  );
  console.log("Admin activation:", JSON.stringify(activation));

  const hasData = must(
    "existing data",
    await svc
      .from("academic_sessions")
      .select("id")
      .eq("tenant_id", tenantId)
      .limit(1),
  );
  if (hasData.length) {
    await seedPayments(tenantId);
    console.log("Demo data already present; payments checked.");
    return;
  }

  // Teacher account with an active membership and a staff record.
  const teacherAuth = await ensureAuthUser(TEACHER.email);
  const teacherProfile = must(
    "teacher profile",
    await svc
      .from("user_profiles")
      .upsert(
        {
          auth_user_id: teacherAuth.id,
          email: TEACHER.email,
          display_name: `${TEACHER.first} ${TEACHER.last}`,
          first_name: TEACHER.first,
          last_name: TEACHER.last,
          status: "active",
        },
        { onConflict: "auth_user_id" },
      )
      .select("id")
      .single(),
  );
  const teacherRole = must(
    "teacher role",
    await svc
      .from("role_templates")
      .select("id")
      .eq("slug", "teacher")
      .single(),
  );
  const teacherMembership = must(
    "teacher membership",
    await svc
      .from("memberships")
      .insert({
        tenant_id: tenantId,
        user_profile_id: teacherProfile.id,
        role_template_id: teacherRole.id,
        status: "active",
        invitation_email: TEACHER.email,
        invitation_status: "accepted",
        activated_at: new Date().toISOString(),
        scope: {},
      })
      .select("id")
      .single(),
  );

  // Academic structure.
  const session = must(
    "session",
    await svc
      .from("academic_sessions")
      .insert({
        tenant_id: tenantId,
        name: "2026/2027",
        start_date: "2026-09-07",
        end_date: "2027-07-23",
        status: "active",
      })
      .select("id")
      .single(),
  );
  const terms = must(
    "terms",
    await svc
      .from("academic_terms")
      .insert(
        [
          ["First term", 1, "2026-09-07", "2026-12-18", "active"],
          ["Second term", 2, "2027-01-11", "2027-04-02", "upcoming"],
          ["Third term", 3, "2027-04-26", "2027-07-23", "upcoming"],
        ].map(([name, sequence, start_date, end_date, status]) => ({
          tenant_id: tenantId,
          session_id: session.id,
          name,
          sequence,
          start_date,
          end_date,
          status,
        })),
      )
      .select("id, sequence"),
  );
  const levels = must(
    "levels",
    await svc
      .from("academic_levels")
      .insert(
        ["JSS 1", "JSS 2", "JSS 3", "SS 1", "SS 2", "SS 3"].map((name, i) => ({
          tenant_id: tenantId,
          name,
          sequence: i + 1,
        })),
      )
      .select("id, name"),
  );
  const departments = must(
    "departments",
    await svc
      .from("departments")
      .insert(
        ["Sciences", "Arts", "Commercial"].map((name) => ({
          tenant_id: tenantId,
          name,
        })),
      )
      .select("id, name"),
  );
  const dept = Object.fromEntries(departments.map((d) => [d.name, d.id]));
  must(
    "subjects",
    await svc.from("subjects").insert(
      [
        ["Mathematics", "Sciences"],
        ["Physics", "Sciences"],
        ["Biology", "Sciences"],
        ["English Language", "Arts"],
        ["Literature", "Arts"],
        ["Economics", "Commercial"],
      ].map(([name, d]) => ({
        tenant_id: tenantId,
        name,
        department_id: dept[d],
      })),
    ),
  );
  must(
    "staff",
    await svc.from("staff").insert({
      tenant_id: tenantId,
      membership_id: teacherMembership.id,
      job_title: "Mathematics teacher",
      department_id: dept.Sciences,
      employment_status: "active",
      hire_date: "2024-09-02",
    }),
  );

  // Students and guardians (sample names only).
  const firstNames = [
    "Chidi",
    "Amaka",
    "Bola",
    "Sade",
    "Emeka",
    "Ngozi",
    "Ibrahim",
    "Zainab",
    "Kunle",
    "Funke",
    "Obinna",
    "Halima",
  ];
  const lastNames = [
    "Adeyemi",
    "Eze",
    "Balogun",
    "Okafor",
    "Musa",
    "Nwosu",
    "Lawal",
    "Ogunleye",
  ];
  const students = must(
    "students",
    await svc
      .from("students")
      .insert(
        Array.from({ length: 24 }, (_, i) => ({
          tenant_id: tenantId,
          admission_number: `NFA/26/${String(i + 1).padStart(3, "0")}`,
          first_name: firstNames[i % firstNames.length],
          last_name: lastNames[(i * 3) % lastNames.length],
          gender: i % 2 ? "female" : "male",
          date_of_birth: `${2010 + (i % 6)}-0${(i % 9) + 1}-1${i % 9}`,
          academic_level_id: levels[i % levels.length].id,
          department_id: Object.values(dept)[i % 3],
          status: "active",
        })),
      )
      .select("id, first_name, last_name"),
  );
  const guardians = must(
    "guardians",
    await svc
      .from("guardians")
      .insert(
        students.slice(0, 12).map((s, i) => ({
          tenant_id: tenantId,
          first_name: i % 2 ? "Mrs" : "Mr",
          last_name: s.last_name,
          email: `guardian${i + 1}@northfield.test`,
          phone: `+23480000000${String(i).padStart(2, "0")}`,
        })),
      )
      .select("id"),
  );
  must(
    "student guardians",
    await svc.from("student_guardians").insert(
      guardians.map((g, i) => ({
        tenant_id: tenantId,
        student_id: students[i].id,
        guardian_id: g.id,
        relationship_label: i % 2 ? "Mother" : "Father",
        is_primary_contact: true,
      })),
    ),
  );

  // Finance: fee structure, a payment category and a few recorded payments.
  const feeCat = must(
    "fee category",
    await svc
      .from("fee_categories")
      .insert({
        tenant_id: tenantId,
        name: "Tuition",
        description: "Termly tuition",
      })
      .select("id")
      .single(),
  );
  must(
    "fee structures",
    await svc.from("fee_structures").insert(
      levels.map((l, i) => ({
        tenant_id: tenantId,
        fee_category_id: feeCat.id,
        name: `${l.name} tuition`,
        amount: 120000 + i * 15000,
        academic_session_id: session.id,
        academic_term_id: terms.find((t) => t.sequence === 1).id,
        academic_level_id: l.id,
      })),
    ),
  );
  must(
    "payment category",
    await svc
      .from("payment_categories")
      .insert({
        tenant_id: tenantId,
        name: "Tuition",
        description: "Tuition payments",
      }),
  );
  await seedPayments(tenantId);

  console.log("\nDone. Sign in at /sign-in:");
  console.log(
    `  Platform  ${PLATFORM_EMAIL}  (password from PLATFORM_ADMIN_PASSWORD)`,
  );
  console.log(
    `  School    ${ADMIN.email}  /  ${SCHOOL_PASSWORD}   -> /${SLUG}`,
  );
  console.log(`  Teacher   ${TEACHER.email}  /  ${SCHOOL_PASSWORD}`);
  console.log(`  Accounts  ${ACCOUNTANT.email}  /  ${SCHOOL_PASSWORD}`);
}

main().catch((e) => {
  console.error("Seed failed:", e.message);
  process.exit(1);
});
