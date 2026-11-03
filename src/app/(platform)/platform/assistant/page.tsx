import { Suspense } from "react";
import { connection } from "next/server";

import { requirePlatformActor } from "@/app/(platform)/platform/access-requests/page";
import ChatOwnerControls from "@/features/chat/components/chat-owner-controls";
import { loadChatOwnerOverview } from "@/features/chat/owner-controls";
import PlatformContentLoading from "../loading";

function Unavailable() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-normal">
        This page is not available.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Assistant usage and limits are visible to the platform owner only.
      </p>
    </section>
  );
}

async function AssistantOwnerContent() {
  await connection();
  const actor = await requirePlatformActor();
  if (!actor) return <Unavailable />;

  const overview = await loadChatOwnerOverview();
  // The database refuses anyone who is not the super administrator, so a
  // failure here is the access check, not a glitch.
  if (!overview.ok) return <Unavailable />;

  return (
    <section className="mx-auto w-full max-w-4xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold tracking-normal text-primary">
          Platform
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">Assistant</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Usage, limits and switches for the landing and school assistants.
          Requests are counted before the model is called, so a cap stops
          spending the moment it is reached.
        </p>
      </div>
      <ChatOwnerControls overview={overview.data} />
    </section>
  );
}

export default function PlatformAssistantPage() {
  return (
    <Suspense fallback={<PlatformContentLoading />}>
      <AssistantOwnerContent />
    </Suspense>
  );
}
