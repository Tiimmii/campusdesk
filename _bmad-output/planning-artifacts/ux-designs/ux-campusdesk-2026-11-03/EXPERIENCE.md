---
name: CampusDesk AI Chat experience
status: draft
created: 2026-11-03
updated: 2026-11-03
sources:
  - _bmad-output/planning-artifacts/prds/prd-campusdesk-2026-11-03/prd.md
design: ./DESIGN.md
---

# Experience: CampusDesk AI Chat

## Foundation

Web only, responsive, inside the existing Next.js app. UI system is shadcn (new-york) with the app's tokens; see [DESIGN.md](./DESIGN.md). Two surfaces share one chat component and differ by data, tools, and entry point.

## Information Architecture

- **Landing assistant**: launcher on the public landing page only (not on auth, admissions or exam pages). One conversation per browser session. No history list.
- **School assistant**: opened from a top-bar button and the command palette entry "Ask the assistant" (also keyboard shortcut `/` when no field is focused, `[ASSUMPTION]`). Inside the panel: a header with title, "New chat" and a recent-conversations menu, the message list, the composer. Hidden entirely when the school has it off (FR-17) or the user is on the Platform console.
- Every answer that cites school data links to the page that owns it.

## Voice and Tone

Plain, short and specific. First person is fine ("I can check the marking queue"). No exclamation marks, no apologising in loops. It says what it did and what it could not do.

| Moment | Copy |
| --- | --- |
| Landing greeting | "Ask me about CampusDesk: admissions, exams, fees, or how to get your school set up." |
| Disclosure | "AI assistant. Chats are saved. Don't share passwords." |
| School greeting | "Ask about your school. I only see what your role can see." |
| No access | "Your role doesn't include that, so I can't look it up." |
| Not known | "I don't have that. You can request access or ask the team." |
| Limit | "You've reached today's limit. It resets tomorrow." |
| Global cap | "The assistant is resting for today. Try again tomorrow." |
| Off | "The assistant is turned off for your school." |
| Error | "That didn't go through. Your message is still here, try again." |

## Component Patterns

- **Launcher / sheet:** opens with a transform and opacity transition under 200 ms; focus moves to the composer; focus returns to the launcher on close.
- **Composer:** Enter sends, Shift+Enter newline; disabled while a send is in flight except Stop; empty or whitespace never sends; capped at 1,000 characters `[ASSUMPTION]`.
- **Streaming message:** tokens append in place; the list auto-scrolls only while the user is at the bottom, and a "Jump to latest" control appears otherwise.
- **Tool chip:** appears when a tool starts, resolves to a result row or a no-access line.
- **Suggested prompts:** landing: "How do admissions work?", "Can parents see results?", "How do I request access?". Admin: "Who owes fees?", "Anything waiting to mark?". Student and parent prompts are narrow equivalents. `[ASSUMPTION]`

## State Patterns

| State | Behaviour |
| --- | --- |
| Empty | Greeting, disclosure, up to three prompts |
| Sending | User message appears at once; assistant placeholder with caret |
| Streaming | Text appends; Stop visible; composer locked |
| Tool running | Chip "Checking ..."; text pauses until result |
| Tool denied | Assistant says so in one line; no retry loop |
| Stopped | Partial answer kept and labelled "Stopped" |
| Error | Inline error under the failed turn with Retry; typed text preserved |
| Rate limited | Notice strip with reset time; composer disabled |
| Global cap or off | Notice strip; launcher stays, composer disabled with the cap or off copy |
| Offline | Notice "You're offline"; send disabled |
| Low quota | Strip shows remaining messages when 3 or fewer |

## Interaction Primitives

Keyboard: `Esc` closes the panel (and cancels nothing in flight unless Stop is used), `Tab` order is header, list, composer, send. `Cmd/Ctrl+K` palette opens the assistant via its entry. Touch: swipe is not required; the close button is always visible. Copy assistant text with a button; links open in the same tab inside the app.

## Accessibility Floor

- Launcher and all icon buttons have accessible names; visible `:focus-visible`.
- The panel is a labelled dialog (`role="dialog"`, modal only on phones); focus trapped while modal; Esc closes.
- The message list is `role="log"` with polite announcements; a streaming message announces when complete, not per token.
- Errors and limit states are text, not colour alone. Targets at least 44px on touch.
- `prefers-reduced-motion`: no caret blink, no slide; opacity change only.
- Text resizes to 200 percent without clipping; no horizontal scroll at 320px.

## Key Flows

**KF-1 Ngozi, landing.** She opens the page, sees the launcher after the hero, and taps it. She picks "Can parents see results?". The answer streams with a source chip. She types "and fees?"; the bot answers in context. **Climax:** she asks how to get started and the bot ends with a "Request access" link she follows.

**KF-2 Adaeze, admin.** She presses `/` on Today. The panel slides in. She asks "who owes fees in JSS 1?". A chip reads "Checking unpaid fees", then a short list with amounts and a link to the ledger. **Climax:** she follows the link without leaving the flow and the panel remembers the conversation on return.

**KF-3 Mr. Bello, teacher.** He asks what is waiting to be marked and sees his own scripts. He asks about another teacher's class. **Climax:** a one-line "Your role doesn't include that", no data.

**KF-4 Tayo, parent, on a phone.** The panel opens full-screen. He asks about Chidi's Mathematics result and gets the published score with a link. **Climax:** he switches to his other child by name and the tool confirms the link to that child.

**KF-5 Limit reached.** A visitor hits the daily cap mid-conversation. The conversation stays readable, the composer is disabled with the reset time, and the request-access link remains.

## Responsive & Platform

Desktop: floating panel (landing) and side sheet (app). Tablet: same as desktop with the sheet at 380px. Phone: full-screen with `dvh` height and keyboard-safe composer.

## Open items

- `[ASSUMPTION]` Keyboard shortcut `/`; conversation list location; the 1,000-character cap. Owner may change any of these.
