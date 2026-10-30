"use client";

import { useEffect, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";

const SIGNED_URL_TTL_SECONDS = 60 * 5;

// Records table rows show up to a full page (10-100) of avatars at once -
// unlike StudentPhotoDialog's own per-row signing (one call, only when
// that row's dialog opens on demand), every visible row's avatar needs a
// URL up front. Batches all distinct, non-null paths for the current page
// into a single createSignedUrls() call instead of one request per row.
export function useSignedPhotoUrls(bucket: string, paths: (string | null)[]) {
  const uniquePaths = Array.from(
    new Set(paths.filter((path): path is string => Boolean(path))),
  ).sort();
  const key = uniquePaths.join("|");
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (uniquePaths.length === 0) {
      setUrls({});
      return;
    }
    let cancelled = false;
    createBrowserSupabaseClient()
      .storage.from(bucket)
      .createSignedUrls(uniquePaths, SIGNED_URL_TTL_SECONDS)
      .then(({ data }) => {
        if (cancelled) return;
        const next: Record<string, string> = {};
        for (const entry of data ?? []) {
          if (entry.path && entry.signedUrl) next[entry.path] = entry.signedUrl;
        }
        setUrls(next);
      });
    return () => {
      cancelled = true;
    };
    // uniquePaths is recomputed every render but is content-identical
    // whenever `key` is unchanged - re-running only on `key`/`bucket`
    // avoids re-signing on every render while still catching real changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucket, key]);

  return urls;
}
