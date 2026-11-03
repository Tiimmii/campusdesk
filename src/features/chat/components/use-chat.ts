"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { parseSseChunk } from "@/features/chat/core/sse-parse";
import { ERROR_MESSAGES } from "@/features/chat/core/guards";
import type { ChatErrorCode, SseEvent } from "@/features/chat/ports/types";

export interface UiTool {
  name: string;
  status: "running" | "done" | "denied";
  link?: { href: string; label: string };
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools: UiTool[];
  sources?: { slug: string; title: string }[];
  stopped?: boolean;
}

export interface ChatNotice {
  code: ChatErrorCode | "offline";
  message: string;
  resetAt?: string;
}

export interface RecentChat {
  id: string;
  title: string;
  lastMessageAt: string;
}

type Phase = "idle" | "sending" | "streaming";

interface LoadResponse {
  conversationId: string | null;
  messages: { role: "user" | "assistant"; text: string }[];
  recent?: RecentChat[];
  suggestions?: string[];
}

interface Retry {
  clientMessageId: string;
  text: string;
  assistantId: string;
}

const BLOCKING: ChatErrorCode[] = ["limit", "cap", "off", "unauthorised"];

// Client state for one assistant. It speaks the SSE contract from AD-1: the
// server owns history, so each send carries only the new message and the
// conversation id.
export function useChat({
  endpoint,
  history = false,
}: {
  endpoint: string;
  // School chats keep a list of recent conversations; landing has one chat.
  history?: boolean;
}) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [notice, setNotice] = useState<ChatNotice | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [canRetry, setCanRetry] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [online, setOnline] = useState(true);
  const [recent, setRecent] = useState<RecentChat[]>([]);
  const [suggestions, setSuggestions] = useState<string[] | null>(null);

  const conversationId = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const retryRef = useRef<Retry | null>(null);
  const phaseRef = useRef<Phase>("idle");
  // Set once the user has sent anything, so a slow history load can never
  // overwrite a conversation that is already under way.
  const startedRef = useRef(false);
  phaseRef.current = phase;

  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const apply = useCallback((data: LoadResponse) => {
    conversationId.current = data.conversationId;
    setMessages(
      data.messages.map((m, i) => ({
        id: `h-${i}`,
        role: m.role,
        text: m.text,
        tools: [],
      })),
    );
    if (data.recent) setRecent(data.recent);
    if (data.suggestions) setSuggestions(data.suggestions);
  }, []);

  const fetchState = useCallback(
    async (id?: string): Promise<LoadResponse | null> => {
      try {
        const url = id
          ? `${endpoint}?conversationId=${encodeURIComponent(id)}`
          : endpoint;
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) return null;
        return (await res.json()) as LoadResponse;
      } catch {
        // History is a convenience: the chat works without it.
        return null;
      }
    },
    [endpoint],
  );

  const load = useCallback(async () => {
    if (loaded) return;
    setLoaded(true);
    const data = await fetchState();
    if (data && !startedRef.current) apply(data);
    else if (data?.recent) setRecent(data.recent);
    if (data?.suggestions) setSuggestions(data.suggestions);
  }, [apply, fetchState, loaded]);

  // After a turn, refresh only the recent list (a light request: the server
  // skips loading the conversation).
  const refreshRecent = useCallback(async () => {
    if (!history) return;
    try {
      const res = await fetch(`${endpoint}?recent=1`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { recent?: RecentChat[] };
      if (data.recent) setRecent(data.recent);
    } catch {
      // The menu is a convenience.
    }
  }, [endpoint, history]);

  const openConversation = useCallback(
    async (id: string) => {
      if (phaseRef.current !== "idle") return;
      startedRef.current = true;
      const data = await fetchState(id);
      if (data) {
        apply(data);
        setNotice(null);
        setCanRetry(false);
        retryRef.current = null;
      }
    },
    [apply, fetchState],
  );

  const newChat = useCallback(() => {
    if (phaseRef.current !== "idle") return;
    startedRef.current = true;
    conversationId.current = null;
    retryRef.current = null;
    setMessages([]);
    setNotice(null);
    setCanRetry(false);
  }, []);

  const patchAssistant = useCallback(
    (id: string, patch: (m: UiMessage) => UiMessage) => {
      setMessages((all) => all.map((m) => (m.id === id ? patch(m) : m)));
    },
    [],
  );

  const send = useCallback(
    async (raw: string, retry?: Retry) => {
      const text = raw.trim();
      if (!text || phaseRef.current !== "idle") return;

      startedRef.current = true;
      const clientMessageId = retry?.clientMessageId ?? crypto.randomUUID();
      const assistantId = retry?.assistantId ?? `a-${clientMessageId}`;
      if (retry) {
        // The empty bubble of the failed attempt was removed, so put it back.
        setMessages((all) =>
          all.some((m) => m.id === assistantId)
            ? all.map((m) =>
                m.id === assistantId
                  ? { ...m, text: "", tools: [], stopped: false }
                  : m,
              )
            : [
                ...all,
                { id: assistantId, role: "assistant", text: "", tools: [] },
              ],
        );
      } else {
        setMessages((all) => [
          ...all,
          { id: `u-${clientMessageId}`, role: "user", text, tools: [] },
          { id: assistantId, role: "assistant", text: "", tools: [] },
        ]);
      }

      setPhase("sending");
      setNotice(null);
      setCanRetry(false);
      retryRef.current = { clientMessageId, text, assistantId };
      const hadConversation = conversationId.current !== null;
      let restart = false;
      const controller = new AbortController();
      abortRef.current = controller;

      const dropEmptyAssistant = () =>
        setMessages((all) =>
          all.filter((m) => !(m.id === assistantId && m.text === "")),
        );

      const handle = (event: SseEvent) => {
        if (event.event === "meta") {
          conversationId.current = event.data.conversationId;
          setRemaining(event.data.remainingToday ?? null);
          if (event.data.sources) {
            patchAssistant(assistantId, (m) => ({
              ...m,
              sources: event.data.sources,
            }));
          }
        } else if (event.event === "delta") {
          setPhase("streaming");
          patchAssistant(assistantId, (m) => ({
            ...m,
            text: m.text + event.data.text,
          }));
        } else if (event.event === "tool") {
          patchAssistant(assistantId, (m) => {
            const others = m.tools.filter((t) => t.name !== event.data.name);
            return { ...m, tools: [...others, event.data] };
          });
        } else if (event.event === "error") {
          const code = event.data.code;
          if (code === "unauthorised" && hadConversation) {
            // The conversation is gone (cleared elsewhere or purged): start a
            // fresh one and send the same message again, once.
            conversationId.current = null;
            restart = true;
            return;
          }
          setNotice({
            code,
            message: event.data.message,
            resetAt: event.data.resetAt,
          });
          if (code === "unauthorised") conversationId.current = null;
          if (code === "model" || code === "overloaded") {
            setCanRetry(true);
          } else {
            // The message was never answered: give the text back to the user.
            setDraft(text);
            retryRef.current = null;
            setMessages((all) =>
              all.filter(
                (m) => m.id !== assistantId && m.id !== `u-${clientMessageId}`,
              ),
            );
          }
        }
      };

      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: text,
            conversationId: conversationId.current ?? undefined,
            clientMessageId,
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error("bad response");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parsed = parseSseChunk(buffer);
          buffer = parsed.rest;
          parsed.events.forEach(handle);
        }
      } catch (error) {
        if (controller.signal.aborted) {
          patchAssistant(assistantId, (m) => ({ ...m, stopped: true }));
        } else {
          console.error("chat request failed", error);
          setNotice({ code: "model", message: ERROR_MESSAGES.model });
          setCanRetry(true);
        }
      } finally {
        dropEmptyAssistant();
        setPhase("idle");
        abortRef.current = null;
        void refreshRecent();
      }
      if (restart) {
        phaseRef.current = "idle";
        void sendRef.current?.(text, { clientMessageId, text, assistantId });
      }
    },
    [endpoint, patchAssistant, refreshRecent],
  );

  const sendRef = useRef<typeof send | null>(null);
  sendRef.current = send;

  // Closing the panel ends any reply still streaming, so it neither keeps
  // spending nor holds the one-reply-at-a-time claim.
  useEffect(() => () => abortRef.current?.abort(), []);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const retry = useCallback(() => {
    const pending = retryRef.current;
    if (pending) void send(pending.text, pending);
  }, [send]);

  const clear = useCallback(async () => {
    abortRef.current?.abort();
    const id = conversationId.current;
    try {
      await fetch(id ? `${endpoint}?conversationId=${id}` : endpoint, {
        method: "DELETE",
      });
    } catch {
      // Clearing locally still resets the visible chat.
    }
    conversationId.current = null;
    retryRef.current = null;
    setMessages([]);
    setNotice(null);
    setCanRetry(false);
    setRemaining(null);
    void refreshRecent();
  }, [endpoint, refreshRecent]);

  const blocked =
    notice !== null && BLOCKING.includes(notice.code as ChatErrorCode);

  return {
    messages,
    phase,
    notice,
    remaining,
    draft,
    setDraft,
    canRetry,
    online,
    blocked,
    recent,
    suggestions,
    openConversation,
    newChat,
    load,
    send,
    stop,
    retry,
    clear,
  };
}
