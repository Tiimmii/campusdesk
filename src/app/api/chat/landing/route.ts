import "server-only";

import { createChatModel } from "@/features/chat/adapters/model-factory";
import { createFtsRetriever } from "@/features/chat/adapters/fts-retriever";
import { createLandingSessionStore } from "@/features/chat/adapters/landing-session";
import { createPgLimiter } from "@/features/chat/adapters/pg-limiter";
import { createSupabaseStore } from "@/features/chat/adapters/supabase-store";
import {
  handleLandingDelete,
  handleLandingGet,
  handleLandingPost,
  type LandingDeps,
} from "@/features/chat/server/landing-handler";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

// Visitors have no login, so every database call here uses the service role
// and is scoped by the visitor's signed session cookie (AD-4).
function buildDeps(): LandingDeps {
  const secret =
    process.env.CHAT_COOKIE_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Missing CHAT_COOKIE_SECRET.");
  const client = createServiceRoleSupabaseClient();
  return {
    model: () => createChatModel(),
    store: createSupabaseStore(client),
    limiter: createPgLimiter(client),
    session: createLandingSessionStore(client),
    retrieve: createFtsRetriever(client),
    secret,
    env: process.env,
    secureCookie: process.env.NODE_ENV === "production",
  };
}

export async function POST(request: Request) {
  return handleLandingPost(request, buildDeps());
}

export async function GET(request: Request) {
  return handleLandingGet(request, buildDeps());
}

export async function DELETE(request: Request) {
  return handleLandingDelete(request, buildDeps());
}
