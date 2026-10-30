"use client";

import { Suspense, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";

import { Spinner } from "@/components/ui/spinner";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { getSafeRedirectPath } from "@/lib/auth/redirects";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

// Every invite/recovery email link in this app (inviteUserByEmail,
// resetPasswordForEmail - see staff/student/access-request
// invitation-service.ts and requestRecoveryAction) points here.
// Supabase Auth's own /auth/v1/verify endpoint issues its result as a URL
// HASH fragment (#access_token=...&refresh_token=...&type=... on success,
// #error=...&error_code=... on failure) - never a `code` query param, and
// never anything a server can see. This used to be a Route Handler that
// only understood `?code=`, so it treated every real invite/recovery link
// - expired or perfectly valid - as a failure and bounced to
// "Invalid email or password" without ever establishing the session. This
// must be a client component so it can read the fragment and call
// setSession itself.
function AuthCallbackInner() {
  const searchParams = useSearchParams();
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const next = getSafeRedirectPath(searchParams.get("next"), "/platform");
    const code = searchParams.get("code");
    const hashParams = new URLSearchParams(window.location.hash.slice(1));

    async function completeSignIn() {
      // Live feedback: every path below used to redirect to
      // /sign-in?error=invalid - the exact same query param signInAction
      // uses for "wrong email/password" - so a broken/expired/already-used
      // invite or recovery link rendered the identical "Invalid email or
      // password" message as mistyped credentials, with no way to tell
      // them apart. link_failed is a distinct query param specifically for
      // "this link itself didn't work," handled separately by
      // AuthErrorBanner. The hash-error case's toast (AuthErrorBanner's own
      // hash-reading effect) still fires first and is more specific when
      // it can - this is the honest fallback for the other three paths,
      // which have no error detail to show.
      if (hashParams.get("error") || hashParams.get("error_code")) {
        window.location.replace(
          `/sign-in?error=link_failed${window.location.hash}`,
        );
        return;
      }

      const accessToken = hashParams.get("access_token");
      const refreshToken = hashParams.get("refresh_token");

      if (accessToken && refreshToken) {
        const supabase = createBrowserSupabaseClient();
        const { error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        window.location.replace(error ? "/sign-in?error=link_failed" : next);
        return;
      }

      // Kept for a PKCE `code` exchange (e.g. a future OAuth provider using
      // the browser client's own flow) - admin-generated invite/recovery
      // links never produce this, since PKCE requires the code_verifier
      // from the browser that originated the request, which an emailed
      // link opened later/elsewhere never has.
      if (code) {
        const supabase = createBrowserSupabaseClient();
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        window.location.replace(error ? "/sign-in?error=link_failed" : next);
        return;
      }

      window.location.replace("/sign-in?error=link_failed");
    }

    void completeSignIn();
  }, [searchParams]);

  return (
    <AuthShell
      description="Hang tight while we confirm your link."
      eyebrow="CampusDesk access"
      title="Signing you in"
    >
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <Spinner />
        Completing sign-in…
      </div>
    </AuthShell>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense>
      <AuthCallbackInner />
    </Suspense>
  );
}
