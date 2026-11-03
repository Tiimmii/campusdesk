import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { signInAction } from "@/features/auth/actions";
import { AuthErrorBanner } from "@/features/auth/components/auth-error-banner";
import { AuthFeedback } from "@/features/auth/components/auth-feedback";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { AuthSubmitButton } from "@/features/auth/components/auth-submit-button";
import { getSafeRedirectPath } from "@/lib/auth/redirects";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function SignInForm({ searchParams }: PageProps) {
  await connection();

  const params = (await searchParams) ?? {};
  const error = firstParam(params.error);
  const status = firstParam(params.status);
  // Bug fix: this used to default to "/platform" whenever no `?next=` query
  // param was present, which meant EVERY plain visit to /sign-in silently
  // submitted an explicit next="/platform" - signInAction's own per-user
  // fallback resolution (see resolveDefaultLandingPath) never got a
  // chance to run, since an explicit `next` always wins there. Falling
  // back to "" instead leaves the hidden field empty when there's nothing
  // real to preserve, letting signInAction resolve the signed-in user's
  // own tenant.
  const next = getSafeRedirectPath(firstParam(params.next), "");

  return (
    <AuthShell
      description="Use the account provided by your school or Platform administrator."
      eyebrow="CampusDesk access"
      footer={
        <Link
          className="font-medium text-foreground underline decoration-primary/40 underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href="/recovery"
        >
          Forgot your password?
        </Link>
      }
      title="Sign in"
    >
      <div className="space-y-4">
        <AuthErrorBanner queryError={error} />

        {status === "signed-out" ? (
          <AuthFeedback tone="neutral">You have been signed out.</AuthFeedback>
        ) : null}

        {status === "password-updated" ? (
          <AuthFeedback tone="success">
            Password updated. Sign in with your new password.
          </AuthFeedback>
        ) : null}

        {status === "activation-incomplete" ? (
          <AuthFeedback tone="error">
            We could not confirm your account setup. If you already completed
            setup, sign in with your new password below. Otherwise, contact your
            Platform administrator for a new invitation.
          </AuthFeedback>
        ) : null}

        <form action={signInAction} className="space-y-4">
          <input type="hidden" name="next" value={next} />
          <div className="space-y-2">
            <label htmlFor="email" className="text-sm font-medium">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="password" className="text-sm font-medium">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <AuthSubmitButton pendingLabel="Signing in">Sign in</AuthSubmitButton>
        </form>
      </div>
    </AuthShell>
  );
}

export default function SignInPage({ searchParams }: PageProps) {
  return (
    <Suspense>
      <SignInForm searchParams={searchParams} />
    </Suspense>
  );
}
