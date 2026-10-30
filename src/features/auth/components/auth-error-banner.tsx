"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AuthFeedback } from "@/features/auth/components/auth-feedback";

// Supabase Auth's own /auth/v1/verify endpoint rejects an expired/already-
// used/malformed invite or recovery link BEFORE it ever reaches this app's
// /auth/callback route - it redirects straight back with the real reason
// attached as a URL hash fragment (#error=...&error_code=...), never a
// query param. Hash fragments are never sent to the server (that's how
// they work), so /auth/callback's own error handling can only ever see
// "no code was present" and falls back to the generic ?error=invalid this
// page already renders - the fragment survives that server redirect
// because browsers reattach the original fragment when the redirect
// response doesn't specify its own, so it's still sitting in the address
// bar, just never read or acted on by anything. This component is the only
// place that actually reads it.
const ERROR_CODE_MESSAGES: Record<string, string> = {
  otp_expired:
    "That invitation or reset link has expired. Ask your administrator to send a new one.",
};

export function AuthErrorBanner({ queryError }: { queryError?: string }) {
  const [hashErrorHandled, setHashErrorHandled] = useState(false);

  useEffect(() => {
    const hash = window.location.hash;
    if (hash.length <= 1) return;

    const params = new URLSearchParams(hash.slice(1));
    const errorCode = params.get("error_code");
    const description = params.get("error_description");
    if (!params.get("error") && !errorCode) return;

    const message =
      (errorCode && ERROR_CODE_MESSAGES[errorCode]) ||
      (description
        ? description.replace(/\+/g, " ")
        : "That link is no longer valid. Ask your administrator for a new one.");

    toast.error(message);
    setHashErrorHandled(true);
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
  }, []);

  if (hashErrorHandled) {
    return null;
  }

  if (queryError === "invalid") {
    return <AuthFeedback tone="error">Invalid email or password.</AuthFeedback>;
  }

  // Live feedback: /auth/callback used to funnel every failure mode (a
  // broken/expired/already-used invite or recovery link included) through
  // this same "invalid" case, so a link problem and a mistyped password
  // showed the identical, misleading "Invalid email or password" message.
  // link_failed is specific to "the link itself didn't work."
  if (queryError === "link_failed") {
    return (
      <AuthFeedback tone="error">
        That link didn&apos;t work - it may have expired or already been used.
        Ask your administrator for a new one, or use &quot;Forgot your
        password?&quot; below.
      </AuthFeedback>
    );
  }

  return null;
}
