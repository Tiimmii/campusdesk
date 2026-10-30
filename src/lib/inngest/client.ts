import "server-only";

import { Inngest } from "inngest";

// INNGEST_DEV disables Inngest's own cloud-mode signature verification on
// /api/inngest, which is correct for local development against the Inngest
// Dev Server but must never reach a real deployment - .env.example/.env.local
// document this, but a comment alone doesn't stop an env var from being
// copied into the wrong place. Fail loudly at startup instead of silently
// running unauthenticated in production.
if (process.env.NODE_ENV === "production" && process.env.INNGEST_DEV) {
  throw new Error(
    "INNGEST_DEV must not be set in production - it disables Inngest's signature verification.",
  );
}

export const inngest = new Inngest({ id: "campusdesk-management-system" });
