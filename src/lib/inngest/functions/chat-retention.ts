import "server-only";

import { inngest } from "@/lib/inngest/client";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

// FR-7: remove expired landing conversations and old budget counters daily.
export const processChatRetention = inngest.createFunction(
  { id: "chat-retention", triggers: [{ cron: "30 3 * * *" }] },
  async ({ step }) => {
    return step.run("purge-expired-chat-data", async () => {
      const { data, error } =
        await createServiceRoleSupabaseClient().rpc("chat_purge_expired");
      if (error) throw new Error(`chat retention failed: ${error.message}`);
      return data;
    });
  },
);
