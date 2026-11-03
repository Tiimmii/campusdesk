import type { SupabaseClient } from "@supabase/supabase-js";

import type { ChatMessage, ChatPart, StorePort } from "../ports/types.ts";

const CLAIM_SECONDS = 60;

// Conversation storage over a Supabase client. Landing turns pass a
// service-role client (anonymous rows have no client policy); school turns
// pass the signed-in user's client so row-level security applies (AD-4).
export function createSupabaseStore(client: SupabaseClient): StorePort {
  return {
    async getOrCreateConversation({ owner, conversationId, expiresAt }) {
      if (conversationId) {
        const base = client
          .from("chat_conversations")
          .select("id")
          .eq("id", conversationId)
          .eq("surface", owner.surface);
        const { data } =
          owner.surface === "landing"
            ? await base
                .eq("anon_session_hash", owner.anonSessionHash ?? "")
                .maybeSingle()
            : await base
                .eq("user_profile_id", owner.userProfileId ?? "")
                .eq("tenant_id", owner.tenantId ?? "")
                .maybeSingle();
        return data ? { id: data.id as string } : null;
      }
      const { data, error } = await client
        .from("chat_conversations")
        .insert({
          surface: owner.surface,
          tenant_id: owner.tenantId ?? null,
          user_profile_id: owner.userProfileId ?? null,
          anon_session_hash: owner.anonSessionHash ?? null,
          expires_at: expiresAt ?? null,
        })
        .select("id")
        .single();
      if (error || !data) return null;
      return { id: data.id as string };
    },

    // Compare-and-set on streaming_until so two tabs cannot stream at once.
    async claimStream(conversationId) {
      const now = new Date();
      const until = new Date(now.getTime() + CLAIM_SECONDS * 1000);
      const { data } = await client
        .from("chat_conversations")
        .update({ streaming_until: until.toISOString() })
        .eq("id", conversationId)
        .or(`streaming_until.is.null,streaming_until.lt.${now.toISOString()}`)
        .select("id");
      return (data?.length ?? 0) > 0;
    },

    async releaseStream(conversationId) {
      await client
        .from("chat_conversations")
        .update({ streaming_until: null })
        .eq("id", conversationId);
    },

    async insertUserMessage({ conversationId, clientMessageId, parts }) {
      const { error } = await client.from("chat_messages").insert({
        conversation_id: conversationId,
        client_message_id: clientMessageId,
        role: "user",
        content: parts,
      });
      if (!error) {
        // The conversation is titled by its first message (the recent list).
        const first = parts.find((part) => part.type === "text") as
          | { text: string }
          | undefined;
        if (first) {
          await client
            .from("chat_conversations")
            .update({ title: first.text.trim().slice(0, 60) })
            .eq("id", conversationId)
            .is("title", null);
        }
        return { inserted: true };
      }
      // 23505 = the unique client message id: this is a retry.
      if (error.code === "23505") return { inserted: false };
      throw new Error(`chat message insert failed: ${error.message}`);
    },

    async appendMessage({
      conversationId,
      role,
      parts,
      stopped,
      inputTokens,
      outputTokens,
    }) {
      const { error } = await client.from("chat_messages").insert({
        conversation_id: conversationId,
        role,
        content: parts,
        stopped: stopped ?? false,
        input_tokens: inputTokens ?? null,
        output_tokens: outputTokens ?? null,
      });
      if (error)
        throw new Error(`chat message insert failed: ${error.message}`);
      await client
        .from("chat_conversations")
        .update({ last_message_at: new Date().toISOString() })
        .eq("id", conversationId);
    },

    async loadHistory(conversationId, limit) {
      const { data, error } = await client
        .from("chat_messages")
        .select("role, content, stopped, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);
      if (error) throw new Error(`chat history load failed: ${error.message}`);
      return (data ?? []).reverse().map(
        (row): ChatMessage => ({
          role: row.role as ChatMessage["role"],
          parts: row.content as ChatPart[],
          stopped: row.stopped as boolean,
        }),
      );
    },
  };
}
