import { Fragment } from "react";
import { Text } from "@react-email/components";

import { EmailLayout, type EmailBranding } from "@/lib/email/templates/base";

// Story 10.3: plain-text composition only (no rich text editor exists
// anywhere in this codebase to build on) - paragraphs split on a blank
// line, matching how a plain <textarea> naturally produces multi-paragraph
// text. Not a new rendering path: this is EmailLayout (s14-1) wrapping
// composed content, exactly like every other email in this codebase.
function paragraphs(body: string) {
  return body
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

// A single Enter press (the natural way to type in a plain <textarea>)
// produces one \n, not the blank-line \n{2,} paragraphs() splits on -
// without this, every single-newline-separated line collapses into one
// run-on line in the rendered email. Renders a <br/> between lines within
// a paragraph, not between paragraphs (Text already provides that spacing).
function renderParagraphLines(paragraph: string) {
  const lines = paragraph.split("\n");
  return lines.map((line, index) => (
    <Fragment key={index}>
      {line}
      {index < lines.length - 1 ? <br /> : null}
    </Fragment>
  ));
}

export function BroadcastEmail({
  subject,
  body,
  branding,
}: {
  subject: string;
  body: string;
  branding?: EmailBranding;
}) {
  return (
    <EmailLayout
      branding={branding}
      eyebrow="Broadcast"
      heading={subject}
      previewText={subject}
    >
      {paragraphs(body).map((paragraph, index) => (
        // Composed prose has no natural per-paragraph identity beyond
        // position - index is stable here since `body` is a fixed string
        // snapshot for the lifetime of this render, not a reorderable list.
        <Text key={index}>{renderParagraphLines(paragraph)}</Text>
      ))}
    </EmailLayout>
  );
}
