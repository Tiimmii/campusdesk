import "server-only";

import { redirect } from "next/navigation";

import { getCurrentProfile } from "@/lib/auth/current-profile";
import { withRedirectParam } from "@/lib/auth/redirects";

export async function requireAuthenticatedUser(returnTo?: string) {
  const actor = await getCurrentProfile();

  if (actor.status === "unauthenticated") {
    redirect(withRedirectParam("/sign-in", returnTo));
  }

  return actor;
}

export async function requireResolvedProfile(returnTo?: string) {
  const actor = await requireAuthenticatedUser(returnTo);

  if (actor.status !== "resolved") {
    return actor;
  }

  return actor;
}
