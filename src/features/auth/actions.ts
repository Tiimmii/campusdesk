"use server";

import { redirect } from "next/navigation";

import { recordAuthAuditEvent } from "@/lib/audit/auth-events";
import { getCanonicalAppUrl } from "@/lib/auth/app-url";
import { getSafeRedirectPath } from "@/lib/auth/redirects";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isPlatformMembership } from "@/lib/authorization/roles";
import {
  passwordUpdateSchema,
  recoverySchema,
  signInSchema,
} from "@/features/auth/schemas";

function formString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

type SignInSupabaseClient = Awaited<
  ReturnType<typeof createServerSupabaseClient>
>;

// Bug fix: the post-login fallback used to be hardcoded to /platform for
// every user, so any school-tenant user who visited /sign-in directly
// (no `?next=`, e.g. a bookmark or typing the URL) landed on the Platform
// platform-admin dashboard - a page they have no access to and that looks
// nothing like their own tenant, easily mistaken for "wrong branding
// appearing." An explicit `next` (e.g. bounced here from a protected
// tenant page) still always takes priority - this only changes what
// happens when there's no `next` to honor. Platform platform members still
// default to /platform, preserving that destination for the audience it
// actually makes sense for.
//
// User feedback: a person with 2+ active tenant memberships (school and/or
// Platform, under one shared login) used to land on whichever this function
// found first - arbitrary, no way to choose. Now routes to
// /choose-workspace instead of guessing whenever there's more than one
// real destination; exactly one destination keeps the direct redirect
// unchanged (no picker interruption for the common single-tenant case).
async function resolveDefaultLandingPath(
  supabase: SignInSupabaseClient,
  authUserId: string,
): Promise<string> {
  const { data: profile } = await supabase
    .from("user_profiles")
    .select("id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  if (!profile) {
    return "/platform";
  }

  const { data: memberships } = await supabase
    .from("memberships")
    .select(
      `
      role_templates ( slug ),
      tenants ( tenant_type, status, deleted_at, slug )
      `,
    )
    .eq("user_profile_id", profile.id)
    .eq("status", "active")
    .is("deleted_at", null);

  const rows = (memberships ?? []) as unknown as {
    role_templates: { slug: string | null } | null;
    tenants: {
      tenant_type: string | null;
      status: string | null;
      deleted_at: string | null;
      slug: string | null;
    } | null;
  }[];

  const isPlatformMember = rows.some((row) =>
    isPlatformMembership({
      roleTemplateSlug: row.role_templates?.slug ?? null,
      tenantType: row.tenants?.tenant_type ?? null,
      tenantStatus: row.tenants?.status ?? null,
      tenantDeletedAt: row.tenants?.deleted_at ?? null,
    }),
  );

  const schoolMemberships = rows.filter(
    (row) =>
      row.tenants?.tenant_type === "school" &&
      !row.tenants?.deleted_at &&
      row.tenants?.slug,
  );

  const destinationCount =
    (isPlatformMember ? 1 : 0) + schoolMemberships.length;

  if (destinationCount > 1) {
    return "/choose-workspace";
  }

  if (isPlatformMember) {
    return "/platform";
  }

  return schoolMemberships[0]?.tenants?.slug
    ? `/${schoolMemberships[0].tenants.slug}`
    : "/platform";
}

export async function signInAction(formData: FormData): Promise<void> {
  const parsed = signInSchema.safeParse({
    email: formString(formData, "email"),
    password: formString(formData, "password"),
    next: formString(formData, "next"),
  });
  const requestedNext = formString(formData, "next");

  // Retry redirects only ever need to round-trip a `next` that was a real,
  // explicit destination (e.g. bounced here from a protected page) - a
  // "" fallback here (not "/platform") means a plain visit with no `next`
  // stays empty through a failed attempt too, so a retry after a mistyped
  // password still reaches resolveDefaultLandingPath below instead of
  // baking /platform into the URL on the first failure.
  if (!parsed.success) {
    redirect(
      `/sign-in?error=invalid&next=${encodeURIComponent(getSafeRedirectPath(requestedNext, ""))}`,
    );
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    await recordAuthAuditEvent({
      action: "auth.sign_in.failure",
      outcome: "failure",
    });
    redirect(
      `/sign-in?error=invalid&next=${encodeURIComponent(getSafeRedirectPath(requestedNext, ""))}`,
    );
  }

  await recordAuthAuditEvent({
    action: "auth.sign_in.success",
    outcome: "success",
    actorAuthUserId: data.user.id,
  });

  const fallback = await resolveDefaultLandingPath(supabase, data.user.id);
  const safeNext = getSafeRedirectPath(requestedNext, fallback);

  redirect(safeNext);
}

export async function requestRecoveryAction(formData: FormData): Promise<void> {
  const parsed = recoverySchema.safeParse({
    email: formString(formData, "email"),
  });

  if (!parsed.success) {
    redirect("/recovery?error=invalid");
  }

  const appUrl = getCanonicalAppUrl();
  const supabase = await createServerSupabaseClient();

  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${appUrl}/auth/callback?next=/update-password`,
  });

  await recordAuthAuditEvent({
    action: "auth.recovery.requested",
    outcome: "pending",
  });

  redirect("/recovery?status=sent");
}

export async function updatePasswordAction(formData: FormData): Promise<void> {
  const parsed = passwordUpdateSchema.safeParse({
    password: formString(formData, "password"),
    confirmPassword: formString(formData, "confirmPassword"),
  });

  if (!parsed.success) {
    redirect("/update-password?error=invalid");
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    redirect("/update-password?error=failed");
  }

  await recordAuthAuditEvent({
    action: "auth.password.updated",
    outcome: "success",
    actorAuthUserId: data.user?.id,
  });

  redirect("/sign-in?status=password-updated");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  await supabase.auth.signOut();
  await recordAuthAuditEvent({
    action: "auth.sign_out.success",
    outcome: "success",
    actorAuthUserId: user?.id,
  });

  redirect("/sign-in?status=signed-out");
}
