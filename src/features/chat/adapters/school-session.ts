import type { SupabaseClient } from "@supabase/supabase-js";

import { partsText } from "../core/message-text.ts";
import type { ChatPart } from "../ports/types.ts";

const MESSAGE_ROWS = 120;

export interface RecentConversation {
  id: string;
  title: string;
  lastMessageAt: string;
}

export interface SchoolSessionStore {
  recent(): Promise<RecentConversation[]>;
  load(conversationId: string): Promise<{
    conversationId: string;
    messages: { role: "user" | "assistant"; text: string }[];
  } | null>;
  remove(conversationId: string): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Lists, reopens and deletes the signed-in user's own conversations in one
// school. The client is the user's session, so row-level security is the real
// boundary; the explicit filters make the intent visible and cheap.
export function createSchoolSessionStore(
  client: SupabaseClient,
  owner: { tenantId: string; userProfileId: string },
): SchoolSessionStore {
  return {
    async recent() {
      const { data } = await client
        .from("chat_conversations")
        .select("id, title, last_message_at")
        .eq("surface", "school")
        .eq("tenant_id", owner.tenantId)
        .eq("user_profile_id", owner.userProfileId)
        .order("last_message_at", { ascending: false })
        .limit(10);
      // The title is the first message, set when it is stored.
      return (data ?? []).map((row) => ({
        id: row.id as string,
        title: (row.title as string | null) || "New chat",
        lastMessageAt: row.last_message_at as string,
      }));
    },

    async load(conversationId) {
      if (!UUID.test(conversationId)) return null;
      const { data: convo } = await client
        .from("chat_conversations")
        .select("id")
        .eq("id", conversationId)
        .eq("surface", "school")
        .eq("tenant_id", owner.tenantId)
        .eq("user_profile_id", owner.userProfileId)
        .maybeSingle();
      if (!convo) return null;
      const { data } = await client
        .from("chat_messages")
        .select("role, content")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(MESSAGE_ROWS);
      // Newest rows, shown oldest first. Tool rows count toward the window
      // but are not displayed, so it is wider than the 60 messages shown.
      const messages = (data ?? []).reverse().flatMap((row) => {
        const text = partsText(row.content as ChatPart[]);
        return text ? [{ role: row.role as "user" | "assistant", text }] : [];
      });
      return { conversationId, messages };
    },

    async remove(conversationId) {
      if (!UUID.test(conversationId)) return;
      await client
        .from("chat_conversations")
        .delete()
        .eq("id", conversationId)
        .eq("surface", "school")
        .eq("tenant_id", owner.tenantId)
        .eq("user_profile_id", owner.userProfileId);
    },
  };
}
