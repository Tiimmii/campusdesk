import Link from "next/link";

import {
  parseSafeMarkdown,
  type Inline,
} from "@/features/chat/core/safe-markdown";

const renderInline = (inlines: Inline[]) =>
  inlines.map((part, i) => {
    if (part.t === "strong") return <strong key={i}>{part.text}</strong>;
    if (part.t === "link") {
      return (
        <Link
          key={i}
          href={part.href}
          className="font-medium underline underline-offset-2"
        >
          {part.label}
        </Link>
      );
    }
    return <span key={i}>{part.text}</span>;
  });

// Renders the safe Markdown subset as React elements. Raw HTML in a reply is
// shown as text, never injected (AD-10).
const MessageText = ({ text }: { text: string }) => {
  const blocks = parseSafeMarkdown(text);
  return (
    <div className="space-y-2">
      {blocks.map((block, i) =>
        block.type === "ul" ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {block.items.map((item, j) => (
              <li key={j}>{renderInline(item)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{renderInline(block.inlines)}</p>
        ),
      )}
    </div>
  );
};

export default MessageText;
