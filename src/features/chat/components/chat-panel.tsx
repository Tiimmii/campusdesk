"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, History, Plus, Square, Trash2, X } from "lucide-react";

import MessageText from "@/features/chat/components/message-text";
import { useChat } from "@/features/chat/components/use-chat";
import { MAX_MESSAGE_CHARS } from "@/features/chat/core/guards";
import { cn } from "@/lib/utils";

export interface ChatPanelProps {
  endpoint: string;
  title: string;
  greeting: string;
  disclosure: string;
  suggestions: string[];
  modal: boolean;
  onClose: () => void;
  variant?: "landing" | "school";
}

const TOOL_LABELS: Record<string, string> = {
  list_modules: "feature areas",
  describe_module: "feature details",
  request_access_path: "how to get started",
  get_marking_queue: "the marking queue",
  get_assessment_status: "exam status",
  get_school_calendar: "the calendar",
  get_attendance_summary: "attendance",
  find_person: "people",
  get_unpaid_fees: "fee balances",
  get_my_results: "your results",
  get_open_assessments: "open exams",
  get_my_fees: "your fees",
  get_children_results: "your children's results",
  get_children_fees: "your children's fees",
};

function resetLabel(resetAt?: string) {
  if (!resetAt) return null;
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const ChatPanel = ({
  endpoint,
  title,
  greeting,
  disclosure,
  suggestions,
  modal,
  onClose,
  variant = "landing",
}: ChatPanelProps) => {
  const school = variant === "school";
  const chat = useChat({ endpoint, history: school });
  const [showRecent, setShowRecent] = useState(false);
  const { load, draft, setDraft } = chat;
  const [text, setText] = useState("");
  const [atBottom, setAtBottom] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    void load();
    inputRef.current?.focus();
  }, [load]);

  // A message that was refused comes back into the box (FR-6).
  useEffect(() => {
    if (draft) {
      setText(draft);
      setDraft("");
    }
  }, [draft, setDraft]);

  useEffect(() => {
    const list = listRef.current;
    if (list && atBottom) list.scrollTop = list.scrollHeight;
  }, [chat.messages, atBottom]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [text]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (modal && event.key === "Tab") {
      const focusable = rootRef.current?.querySelectorAll<HTMLElement>(
        "button:not([disabled]), textarea:not([disabled]), a[href]",
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const submit = () => {
    const value = text;
    if (!value.trim()) return;
    setText("");
    setAtBottom(true);
    void chat.send(value);
  };

  const busy = chat.phase !== "idle";
  const disabled = chat.blocked || !chat.online;
  const empty = chat.messages.length === 0;
  const reset = resetLabel(chat.notice?.resetAt);
  const lastId = chat.messages[chat.messages.length - 1]?.id;

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={title}
      aria-modal={modal || undefined}
      onKeyDown={onKeyDown}
      className="flex h-full w-full flex-col bg-paper text-ink"
    >
      <header className="flex items-center justify-between gap-2 border-b border-ink/15 px-4 py-3">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        <div className="flex items-center gap-1">
          {school && (
            <>
              <button
                type="button"
                onClick={() => {
                  chat.newChat();
                  setShowRecent(false);
                  inputRef.current?.focus();
                }}
                className="inline-flex h-11 items-center gap-1.5 whitespace-nowrap px-3 text-[0.8125rem] text-ink/75 underline-offset-4 hover:underline max-[420px]:px-2.5"
              >
                <Plus aria-hidden className="size-4" />
                <span className="max-[420px]:sr-only">New chat</span>
              </button>
              {chat.recent.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowRecent((open) => !open)}
                  aria-expanded={showRecent}
                  aria-label="Recent chats"
                  className="inline-flex size-11 items-center justify-center hover:bg-ink/5"
                >
                  <History aria-hidden className="size-4" />
                </button>
              )}
            </>
          )}
          {!empty && (
            <button
              type="button"
              onClick={() => void chat.clear()}
              className="inline-flex h-11 items-center gap-1.5 whitespace-nowrap px-3 text-[0.8125rem] text-ink/75 underline-offset-4 hover:underline max-[420px]:px-2.5"
            >
              <Trash2 aria-hidden className="size-4" />
              <span className="max-[420px]:sr-only">Clear chat</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close assistant"
            className="inline-flex size-11 items-center justify-center hover:bg-ink/5"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
      </header>

      {school && showRecent && chat.recent.length > 0 && (
        <ul
          aria-label="Recent chats"
          className="max-h-48 divide-y divide-ink/10 overflow-y-auto border-b border-ink/15"
        >
          {chat.recent.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  void chat.openConversation(item.id);
                  setShowRecent(false);
                }}
                className="min-h-11 w-full px-4 py-2 text-left text-[0.875rem] hover:bg-ink/5"
              >
                {item.title}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div
        ref={listRef}
        role="log"
        aria-label="Conversation"
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 48);
        }}
        className="relative flex-1 space-y-3 overflow-y-auto px-4 py-4"
      >
        {empty && (
          <div className="space-y-4">
            <p className="text-[0.9375rem] leading-relaxed">{greeting}</p>
            <p className="text-[0.8125rem] text-ink/70">{disclosure}</p>
            <div className="flex flex-col items-start gap-2">
              {(chat.suggestions ?? suggestions).map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={disabled}
                  onClick={() => void chat.send(suggestion)}
                  className="min-h-11 border border-ink/25 px-3 py-2 text-left text-[0.9375rem] transition-colors duration-150 hover:bg-ink/5 disabled:opacity-50"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}

        {chat.messages.map((message) => {
          const streaming =
            message.role === "assistant" &&
            message.id === lastId &&
            busy &&
            message.text.length > 0 &&
            chat.phase === "streaming";
          return (
            <div
              key={message.id}
              className={cn(
                "flex flex-col gap-1",
                message.role === "user" ? "items-end" : "items-start",
              )}
            >
              {message.tools.map((tool) => (
                <span
                  key={tool.name}
                  className="inline-flex items-center gap-1 border border-ink/20 px-2 py-0.5 text-[0.8125rem] text-ink/75"
                >
                  {tool.status === "running"
                    ? `Checking ${TOOL_LABELS[tool.name] ?? "details"}`
                    : tool.status === "denied"
                      ? "That isn't available"
                      : `Used: ${TOOL_LABELS[tool.name] ?? "lookup"}`}
                </span>
              ))}
              {(message.text || message.role === "user") && (
                <div
                  aria-busy={streaming || undefined}
                  className={cn(
                    "max-w-[90%] px-3 py-2 text-[0.9375rem] leading-relaxed",
                    message.role === "user"
                      ? "max-w-[80%] whitespace-pre-wrap bg-ink text-paper"
                      : "bg-paper-2",
                  )}
                >
                  {message.role === "user" ? (
                    message.text
                  ) : (
                    <MessageText text={message.text} />
                  )}
                  {streaming && (
                    <span
                      aria-hidden
                      className="ml-0.5 inline-block h-4 w-0.5 translate-y-0.5 bg-ink motion-safe:animate-pulse"
                    />
                  )}
                </div>
              )}
              {message.stopped && (
                <span className="text-[0.8125rem] text-ink/70">Stopped</span>
              )}
              {message.sources && message.sources.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {message.sources.map((source) => (
                    <span
                      key={source.slug}
                      className="border border-ink/15 px-2 py-0.5 text-[0.75rem] text-ink/70"
                    >
                      {source.title}
                    </span>
                  ))}
                </div>
              )}
              {message.tools
                .filter((tool) => tool.link)
                .map((tool) => (
                  <Link
                    key={`${tool.name}-link`}
                    href={tool.link!.href}
                    className="text-[0.875rem] font-medium underline underline-offset-2"
                  >
                    {tool.link!.label}
                  </Link>
                ))}
            </div>
          );
        })}

        {chat.phase === "sending" && (
          <p className="text-[0.8125rem] text-ink/70" aria-live="off">
            Sending
          </p>
        )}

        {!atBottom && !empty && (
          <button
            type="button"
            onClick={() => {
              const list = listRef.current;
              if (list) list.scrollTop = list.scrollHeight;
              setAtBottom(true);
            }}
            className="sticky bottom-0 ml-auto block min-h-11 border border-ink/25 bg-paper px-3 text-[0.8125rem]"
          >
            Jump to latest
          </button>
        )}
      </div>

      <div className="border-t border-ink/15 px-4 py-3">
        {(chat.notice || !chat.online) && (
          <div
            role="status"
            className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 border border-ink/25 bg-paper-2 px-3 py-2 text-[0.875rem]"
          >
            <span>
              {!chat.online
                ? "You're offline. Reconnect to keep chatting."
                : chat.notice?.message}
              {reset && chat.notice?.code === "limit"
                ? ` Resets about ${reset}.`
                : ""}
            </span>
            {chat.canRetry && chat.online && (
              <button
                type="button"
                onClick={chat.retry}
                className="min-h-11 font-medium underline underline-offset-2"
              >
                Retry
              </button>
            )}
            {!school &&
              (chat.notice?.code === "limit" ||
                chat.notice?.code === "cap" ||
                chat.notice?.code === "off") && (
                <Link
                  href="/request-access"
                  className="min-h-11 py-3 font-medium underline underline-offset-2"
                >
                  Request access
                </Link>
              )}
          </div>
        )}
        {!chat.notice && chat.remaining !== null && chat.remaining <= 3 && (
          <p className="mb-2 text-[0.8125rem] text-ink/70">
            {chat.remaining === 0
              ? "That was your last message today."
              : `${chat.remaining} ${chat.remaining === 1 ? "message" : "messages"} left today.`}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex items-end gap-2"
        >
          <label className="sr-only" htmlFor="chat-input">
            Message
          </label>
          <textarea
            id="chat-input"
            ref={inputRef}
            value={text}
            rows={1}
            maxLength={MAX_MESSAGE_CHARS}
            disabled={disabled}
            placeholder={disabled ? "Chat unavailable" : "Ask a question"}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
            className="min-h-11 flex-1 resize-none border border-ink/30 bg-paper px-3 py-2.5 text-[1rem] leading-snug placeholder:text-ink/55 disabled:opacity-60"
          />
          {busy ? (
            <button
              type="button"
              onClick={chat.stop}
              className="inline-flex h-11 items-center gap-1.5 border border-ink px-4 text-[0.9375rem] font-semibold"
            >
              <Square aria-hidden className="size-3.5 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={disabled || !text.trim()}
              aria-label="Send message"
              className="inline-flex size-11 items-center justify-center bg-ink text-paper transition-colors duration-150 hover:bg-ink-2 disabled:opacity-40"
            >
              <ArrowUp aria-hidden className="size-5" />
            </button>
          )}
        </form>
        {text.length >= MAX_MESSAGE_CHARS - 150 && (
          <p className="mt-1 text-right text-[0.75rem] text-ink/70">
            {text.length}/{MAX_MESSAGE_CHARS}
          </p>
        )}
      </div>
    </div>
  );
};

export default ChatPanel;
