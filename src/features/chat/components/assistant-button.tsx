"use client";

import { MessageCircleIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { openAssistant } from "@/features/chat/components/assistant-events";

const AssistantButton = () => (
  <Button
    type="button"
    variant="ghost"
    className="h-9 gap-1.5 px-2 sm:px-3"
    aria-label="Ask the assistant"
    onClick={openAssistant}
  >
    <MessageCircleIcon aria-hidden="true" className="size-4" />
    <span className="hidden text-sm lg:inline">Ask</span>
  </Button>
);

export default AssistantButton;
