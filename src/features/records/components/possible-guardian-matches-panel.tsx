"use client";

import { useState, useTransition } from "react";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { searchPossibleGuardianMatches } from "@/features/records/guardian-actions";
import type { PossibleGuardianMatch } from "@/features/records/guardian-queries";

const inputClassName =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";

export function PossibleGuardianMatchesPanel({
  tenantId,
  tenantSlug,
}: {
  tenantId: string;
  tenantSlug: string;
}) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [matches, setMatches] = useState<PossibleGuardianMatch[] | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleCheck() {
    startTransition(async () => {
      const result = await searchPossibleGuardianMatches(tenantId, tenantSlug, {
        firstName,
        lastName,
        email,
        phone,
      });
      setMatches(result);
    });
  }

  return (
    <section
      aria-labelledby="possible-guardian-matches-heading"
      className="space-y-3 rounded-lg border border-dashed p-4"
    >
      <div className="space-y-1">
        <h3
          className="text-sm font-semibold"
          id="possible-guardian-matches-heading"
        >
          Check for an existing guardian first
        </h3>
        <p className="text-sm text-muted-foreground">
          Enter a name, email, or phone number to check whether this guardian
          already exists before creating a new record.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <label className="grid gap-1 text-sm font-medium">
          First name
          <input
            className={inputClassName}
            onChange={(event) => setFirstName(event.target.value)}
            type="text"
            value={firstName}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Last name
          <input
            className={inputClassName}
            onChange={(event) => setLastName(event.target.value)}
            type="text"
            value={lastName}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Email
          <input
            className={inputClassName}
            onChange={(event) => setEmail(event.target.value)}
            type="text"
            value={email}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Phone
          <input
            className={inputClassName}
            onChange={(event) => setPhone(event.target.value)}
            type="text"
            value={phone}
          />
        </label>
      </div>

      {isPending ? (
        <PendingButton
          disabled
          pendingLabel="Checking"
          size="sm"
          variant="outline"
        >
          Check for existing guardians
        </PendingButton>
      ) : (
        <Button onClick={handleCheck} size="sm" variant="outline">
          Check for existing guardians
        </Button>
      )}

      {matches ? (
        matches.length === 0 ? (
          <FeedbackMessage tone="neutral">
            No existing guardian matches these details.
          </FeedbackMessage>
        ) : (
          <div aria-live="polite" className="space-y-2">
            <p className="text-sm font-medium">
              Possible matches - link one of these instead of creating a new
              record:
            </p>
            <ul className="space-y-1 text-sm">
              {matches.map((match) => (
                <li
                  className="rounded-md border bg-muted/40 px-3 py-2"
                  key={match.id}
                >
                  {match.firstName} {match.lastName}
                  {match.email ? ` · ${match.email}` : ""}
                  {match.phone ? ` · ${match.phone}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )
      ) : null}
    </section>
  );
}
