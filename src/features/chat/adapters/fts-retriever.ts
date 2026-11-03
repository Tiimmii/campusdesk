import type { SupabaseClient } from "@supabase/supabase-js";

import type { RetrievedChunk } from "../ports/types.ts";

// Below this rank a chunk is noise: returning nothing lets the assistant say
// it does not know instead of improvising from a weak match (AD-7).
const MIN_RANK = 0.15;

export function createFtsRetriever(client: SupabaseClient) {
  return async function retrieve(query: string): Promise<RetrievedChunk[]> {
    const { data, error } = await client.rpc("chat_search_knowledge", {
      p_query: query,
      p_limit: 3,
      p_min_rank: MIN_RANK,
    });
    if (error || !data) return [];
    return (data as RetrievedChunk[]).map(({ slug, title, body }) => ({
      slug,
      title,
      body,
    }));
  };
}
