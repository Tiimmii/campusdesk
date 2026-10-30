import "server-only";

import { cache } from "react";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type CurrentUserResult =
  | { status: "unauthenticated"; user: null }
  | {
      status: "authenticated";
      user: {
        id: string;
        email?: string;
      };
    };

// React.cache() only dedupes within a single request's render pass (Next.js
// resets it per request) - it never persists across requests, so this stays
// exactly as fresh as before. It exists purely so that the several call
// sites that independently need "who is this" within one navigation (layout,
// page, and anything each of those calls) share one Supabase Auth network
// round trip instead of one each. Never wrap this in a cross-request cache
// ("use cache", cookies, etc.) - Supabase explicitly requires getUser() to
// hit the Auth server fresh so a revoked/expired session is rejected
// immediately, not up to a cache TTL later.
export const getCurrentUser = cache(async (): Promise<CurrentUserResult> => {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { status: "unauthenticated", user: null };
  }

  return {
    status: "authenticated",
    user: {
      id: user.id,
      email: user.email ?? undefined,
    },
  };
});
