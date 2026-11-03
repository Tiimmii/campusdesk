"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";

import ChatPanel from "@/features/chat/components/chat-panel";
import { LANDING_CHAT } from "@/features/chat/content/ui-copy";
import { cn } from "@/lib/utils";

const PHONE_QUERY = "(max-width: 639px)";

// The landing assistant: a launcher that appears once the hero has settled,
// and a panel that is a floating card on desktop and full screen on a phone.
const LandingChat = () => {
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [phone, setPhone] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const timer = window.setTimeout(() => setReady(true), reduce ? 0 : 1600);
    const media = window.matchMedia(PHONE_QUERY);
    const sync = () => setPhone(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => {
      window.clearTimeout(timer);
      media.removeEventListener("change", sync);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setShown(false);
      return;
    }
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const close = useCallback(() => {
    setOpen(false);
    launcher.current?.focus();
  }, []);

  return (
    <>
      {open && (
        <div
          className={cn(
            "fixed inset-0 z-[500] border-ink/20 bg-paper shadow-[0_8px_30px_rgba(0,0,0,0.18)] transition-[opacity,transform] duration-200 motion-reduce:transition-none sm:inset-auto sm:bottom-24 sm:right-6 sm:h-[min(640px,calc(100dvh-7rem))] sm:w-[400px] sm:border",
            shown ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
          )}
        >
          <ChatPanel
            endpoint="/api/chat/landing"
            title={LANDING_CHAT.title}
            greeting={LANDING_CHAT.greeting}
            disclosure={LANDING_CHAT.disclosure}
            suggestions={LANDING_CHAT.suggestions}
            modal={phone}
            onClose={close}
          />
        </div>
      )}
      {ready && (
        <button
          ref={launcher}
          type="button"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => (open ? close() : setOpen(true))}
          className={cn(
            "fixed bottom-5 right-5 z-[450] inline-flex h-12 items-center gap-2 bg-ink px-5 text-[0.95rem] font-semibold text-paper shadow-[0_6px_20px_rgba(0,0,0,0.2)] transition-colors duration-150 hover:bg-ink-2 sm:bottom-6 sm:right-6",
            open && "max-sm:hidden",
          )}
        >
          <MessageCircle aria-hidden className="size-5" />
          {LANDING_CHAT.launcher}
        </button>
      )}
    </>
  );
};

export default LandingChat;
