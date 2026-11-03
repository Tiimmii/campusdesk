import type { SupabaseClient } from "@supabase/supabase-js";

import { partsText } from "../core/message-text.ts";
import type { ChatPart } from "../ports/types.ts";

const MESSAGE_ROWS = 120;

export interface LandingSessionStore {
  latest(anonSessionHash: string): Promise<{
    conversationId: string;
    messages: { role: "user" | "assistant"; text: string }[];
  } | null>;
  clear(anonSessionHash: string): Promise<void>;
}

// Reads and clears a visitor's own conversation (FR-3, FR-7). Service-role
// client only: anonymous rows have no client policy.
export function createLandingSessionStore(
  client: SupabaseClient,
): LandingSessionStore {
  return {
    async latest(anonSessionHash) {
      const { data: convo } = await client
        .from("chat_conversations")
        .select("id")
        .eq("surface", "landing")
        .eq("anon_session_hash", anonSessionHash)
        .order("last_message_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!convo) return null;
      const { data } = await client
        .from("chat_messages")
        .select("role, content")
        .eq("conversation_id", convo.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(MESSAGE_ROWS);
      const messages = (data ?? []).reverse().flatMap((row) => {
        const text = partsText(row.content as ChatPart[]);
        return text ? [{ role: row.role as "user" | "assistant", text }] : [];
      });
      return { conversationId: convo.id as string, messages };
    },
    async clear(anonSessionHash) {
      await client
        .from("chat_conversations")
        .delete()
        .eq("surface", "landing")
        .eq("anon_session_hash", anonSessionHash);
    },
  };
}
