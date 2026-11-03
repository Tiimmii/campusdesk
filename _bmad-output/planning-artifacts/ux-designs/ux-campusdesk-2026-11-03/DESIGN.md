---
name: CampusDesk AI Chat
status: draft
created: 2026-11-03
updated: 2026-11-03
sources:
  - _bmad-output/planning-artifacts/prds/prd-campusdesk-2026-11-03/prd.md
  - src/app/globals.css
colors:
  surface: "hsl(var(--background))"
  surface-raised: "hsl(var(--card))"
  ink: "hsl(var(--foreground))"
  ink-muted: "hsl(var(--muted-foreground))"
  brand: "hsl(var(--primary))"
  brand-ink: "hsl(var(--primary-foreground))"
  signal: "hsl(var(--accent))"
  focus: "hsl(var(--ring))"
  danger: "hsl(var(--destructive))"
  border: "hsl(var(--border))"
typography:
  body: { fontFamily: "var(--font-body)", fontSize: 15px, lineHeight: 1.55 }
  label: { fontFamily: "var(--font-body)", fontSize: 13px, lineHeight: 1.4 }
  heading: { fontFamily: "var(--font-display)", fontSize: 18px, lineHeight: 1.25 }
  figure: { fontFamily: "var(--font-figure)", fontSize: 14px }
rounded:
  panel: "var(--radius)"
  bubble: 12px
  pill: 9999px
spacing:
  unit: 4px
  panel-pad: 16px
  turn-gap: 12px
components:
  launcher: { size: 48px, background: "{colors.brand}", color: "{colors.brand-ink}", rounded: "{rounded.pill}" }
  panel-desktop: { width: 400px, height: "min(640px, 100dvh - 96px)" }
  message-user: { background: "{colors.brand}", color: "{colors.brand-ink}", rounded: "{rounded.bubble}" }
  message-assistant: { background: "{colors.surface-raised}", color: "{colors.ink}", rounded: "{rounded.bubble}" }
  tool-chip: { background: "{colors.surface}", color: "{colors.ink-muted}", rounded: "{rounded.pill}" }
---

# Design: CampusDesk AI Chat

`[ASSUMPTION]` The chat inherits the app's existing tokens and shadcn components (new-york style) rather than introducing a visual identity of its own. Light and dark follow the app theme.

## Brand & Style

The assistant looks like part of the product, not a bolted-on widget. Quiet, utilitarian, no mascot, no sparkle iconography, no gradient. The brand colour (deep navy in light, lime in dark per existing tokens) marks the user's own messages and the launcher; the assistant's messages sit on a raised neutral surface. In the school app the panel picks up the school's accent only through the existing top-bar accent, never inside the message area.

## Colors

Use semantic tokens only; no literal hex in components. `signal` (lime) is reserved for the streaming caret and the single primary action in the panel (Send). Errors use `danger` with text, not colour alone. Muted ink for timestamps, tool chips and the AI notice; contrast must stay at or above 4.5:1 in both themes.

## Typography

Body face for all message text at 15px. Labels (timestamps, tool chips, quota notice) are the body face at 13px, sentence case, no tracked capitals. The display face appears only in the panel title. Numbers in tool results (amounts, counts) use the figure face so columns align.

## Layout & Spacing

- **Landing, desktop:** a 48px round launcher fixed bottom-right with 24px inset opens a 400px panel anchored above it. The launcher never covers the page's primary action at 1280x800; it appears after the hero has settled.
- **In-app, desktop:** a right-side sheet 420px wide from the top bar; the page behind stays visible and scrollable.
- **Phone (390x844):** the panel is full-screen with a close button; the input sits above the on-screen keyboard (use dynamic viewport height).
- Messages 12px apart; panel padding 16px; assistant messages cap at 90 percent width, user messages at 80 percent.

## Elevation & Depth

Panel gets one shadow level and a 1px border; no blur, no glass. The launcher has the same shadow. No nested cards: tool results render inline inside the assistant message as plain rows with a hairline divider.

## Shapes

Panel uses the app radius; message bubbles 12px with the corner nearest the speaker squared to 4px; launcher and chips are pills.

## Components

- **Launcher** with an accessible name ("Ask CampusDesk" on landing, "Ask the assistant" in app) and a visible focus ring.
- **Message** (user / assistant), with copy on assistant messages.
- **Streaming caret**: a 2px signal-coloured caret that blinks only without reduced motion.
- **Tool chip**: "Checking the marking queue" while running, collapsing to "Used: marking queue" afterwards, linking to the page when the tool returns one.
- **Source chip** (landing): the FAQ chunk title the answer was grounded in.
- **Composer**: auto-growing textarea, Send, and Stop while streaming; character counter appears near the limit.
- **Notice strip**: AI disclosure, quota remaining when low, and off or limit states.
- **Suggested prompts**: up to three, per role, on an empty conversation.

## Do's and Don'ts

- Do keep the empty state to a greeting, the disclosure and up to three prompts.
- Do show tool activity honestly; never fake "thinking".
- Don't use sparkle or robot icons, avatars with faces, or typing-bubble animations.
- Don't tween width, height, top or left; open and close with transform and opacity only.
- Don't colour-code state without text.
