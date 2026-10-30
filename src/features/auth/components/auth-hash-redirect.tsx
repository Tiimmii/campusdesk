"use client";

import { Suspense, useEffect } from "react";
import { usePathname } from "next/navigation";

// Live feedback: a real recovery link landed on plain "http://host/#access_
// token=...&type=recovery" instead of "/auth/callback" - Supabase fell back
// to site_url instead of honoring the app's redirectTo (which always points
// at /auth/callback), even though every invite/recovery call in this app
// builds that same redirectTo. Whatever causes Supabase to occasionally
// prefer site_url, the result is a valid, still-unconsumed session sitting
// in the hash of whatever page site_url happens to be (the marketing
// homepage) - a fully static Server Component with no code that reads the
// hash, so the user just sees a page that "does nothing." This component is
// a global safety net: mounted once in the root layout, it runs on every
// page, and if it ever finds Supabase auth hash params that aren't already
// on /auth/callback, it forwards them there (preserving the hash) so the
// existing callback logic can still complete sign-in / password reset
// instead of the token being silently stranded.
function AuthHashRedirectInner() {
  const pathname = usePathname();

  useEffect(() => {
    // Live feedback: an expired/used recovery link looped forever between
    // /sign-in and /auth/callback. /auth/callback deliberately redirects a
    // hash error to /sign-in?error=link_failed#error=... so AuthErrorBanner
    // there can read and display the specific reason - but this component
    // didn't know that hash had already been handled, saw an auth hash
    // sitting on /sign-in, and forwarded it back to /auth/callback, which
    // immediately bounced it back to /sign-in with the same hash still
    // attached. It also won that race every time: this component lives in
    // the root layout with no async dependency, so its effect fires before
    // AuthErrorBanner - nested inside /sign-in's `await connection()`
    // Server Component - has even mounted. /sign-in already owns hash-error
    // display via AuthErrorBanner, so the safety net must stay out of its
    // way there exactly like it already does for /auth/callback itself.
    if (pathname === "/auth/callback" || pathname === "/sign-in") return;

    const hash = window.location.hash;
    if (!hash || hash.length < 2) return;

    const hashParams = new URLSearchParams(hash.slice(1));
    const isAuthHash =
      hashParams.has("access_token") ||
      hashParams.has("error") ||
      hashParams.has("error_code");
    if (!isAuthHash) return;

    const next =
      hashParams.get("type") === "recovery" ? "/update-password" : null;
    const query = next ? `?next=${encodeURIComponent(next)}` : "";

    window.location.replace(`/auth/callback${query}${hash}`);
  }, [pathname]);

  return null;
}

// usePathname requires a Suspense boundary here - it's used at the root
// layout, above every route's own Suspense boundaries.
export function AuthHashRedirect() {
  return (
    <Suspense>
      <AuthHashRedirectInner />
    </Suspense>
  );
}
