import { Suspense } from "react";
import { connection } from "next/server";

import { requirePlatformActor } from "@/app/(platform)/platform/access-requests/page";
import { BroadcastCreditPricingControl } from "@/features/tenants/components/broadcast-credit-pricing-control";
import { getBroadcastCreditPricing } from "@/features/tenants/broadcast-credit-pricing-queries";
import PlatformContentLoading from "../loading";

function AccessDenied() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Platform access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this Platform surface is not available
        for your profile.
      </p>
    </section>
  );
}

async function PlatformBroadcastCreditsContent() {
  await connection();

  const actor = await requirePlatformActor();
  if (!actor) {
    return <AccessDenied />;
  }

  // Review fix: unlike the tenant-side broadcasts page, this call was
  // previously unguarded - a transient read failure would throw to the
  // nearest error boundary instead of still rendering the settings form the
  // price could be fixed through.
  let currentPrice: number | null = null;
  try {
    currentPrice = await getBroadcastCreditPricing();
  } catch (error) {
    console.error(
      "[platform/broadcast-credits] getBroadcastCreditPricing failed:",
      error,
    );
  }

  return (
    <section className="mx-auto w-full max-w-3xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Platform
        </p>
        <h1
          id="platform-broadcast-credits-heading"
          className="text-3xl font-semibold tracking-normal"
        >
          Broadcast Credits
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Set the platform-wide price schools pay per broadcast credit when
          purchasing online. This applies to every school - there is no
          per-school pricing.
        </p>
      </div>

      <BroadcastCreditPricingControl
        currentPricePerCreditNaira={currentPrice}
      />
    </section>
  );
}

export default function PlatformBroadcastCreditsPage() {
  return (
    <Suspense fallback={<PlatformContentLoading />}>
      <PlatformBroadcastCreditsContent />
    </Suspense>
  );
}
