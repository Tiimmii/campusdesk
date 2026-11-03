"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import ChatPanel from "@/features/chat/components/chat-panel";
import { OPEN_ASSISTANT_EVENT } from "@/features/chat/components/assistant-events";
import { SCHOOL_CHAT } from "@/features/chat/content/ui-copy";
import { cn } from "@/lib/utils";

const PHONE_QUERY = "(max-width: 639px)";

function typingInField(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  );
}

// The school assistant: a side sheet on desktop, full screen on a phone. It
// opens from the top-bar button, the command palette, or "/" when no field
// has focus; the page behind stays visible and scrollable on desktop.
const SchoolAssistant = ({ tenantSlug }: { tenantSlug: string }) => {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [phone, setPhone] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);

  const show = useCallback(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setOpen(true);
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    returnFocus.current?.focus();
  }, []);

  useEffect(() => {
    const media = window.matchMedia(PHONE_QUERY);
    const sync = () => setPhone(media.matches);
    sync();
    media.addEventListener("change", sync);
    const onOpen = () => show();
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typingInField(event.target)
      ) {
        return;
      }
      event.preventDefault();
      show();
    };
    window.addEventListener(OPEN_ASSISTANT_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener(OPEN_ASSISTANT_EVENT, onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, [show]);

  useEffect(() => {
    if (!open) {
      setShown(false);
      return;
    }
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 z-[60] border-l bg-background shadow-xl transition-[opacity,transform] duration-200 motion-reduce:transition-none sm:inset-y-0 sm:left-auto sm:right-0 sm:w-[420px]",
        shown ? "translate-x-0 opacity-100" : "translate-x-3 opacity-0",
      )}
    >
      <ChatPanel
        variant="school"
        endpoint={`/api/chat/school/${tenantSlug}`}
        title={SCHOOL_CHAT.title}
        greeting={SCHOOL_CHAT.greeting}
        disclosure={SCHOOL_CHAT.disclosure}
        suggestions={SCHOOL_CHAT.suggestions}
        modal={phone}
        onClose={close}
      />
    </div>
  );
};

export default SchoolAssistant;
