import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { requestRecoveryAction } from "@/features/auth/actions";
import { AuthFeedback } from "@/features/auth/components/auth-feedback";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { AuthSubmitButton } from "@/features/auth/components/auth-submit-button";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function RecoveryForm({ searchParams }: PageProps) {
  await connection();

  const params = (await searchParams) ?? {};
  const error = firstParam(params.error);
  const status = firstParam(params.status);

  return (
    <AuthShell
      description="Enter your email and we will send recovery instructions if access is available."
      eyebrow="Account recovery"
      footer={
        <Link
          className="font-medium text-foreground underline decoration-primary/40 underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href="/sign-in"
        >
          Back to sign in
        </Link>
      }
      title="Recover access"
    >
      <div className="space-y-4">
        {error === "invalid" ? (
          <AuthFeedback tone="error">Enter a valid email address.</AuthFeedback>
        ) : null}

        {status === "sent" ? (
          <AuthFeedback tone="success">
            Check your email for recovery instructions.
          </AuthFeedback>
        ) : null}

        <form action={requestRecoveryAction} className="space-y-4">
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
          <AuthSubmitButton pendingLabel="Sending recovery email">
            Send recovery email
          </AuthSubmitButton>
        </form>
      </div>
    </AuthShell>
  );
}

export default function RecoveryPage({ searchParams }: PageProps) {
  return (
    <Suspense>
      <RecoveryForm searchParams={searchParams} />
    </Suspense>
  );
}
