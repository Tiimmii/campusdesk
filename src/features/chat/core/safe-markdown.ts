// A deliberately tiny Markdown subset for assistant replies (AD-10): paragraphs,
// bullet lists, bold, and links to same-origin paths only. Everything else,
// including raw HTML and images, stays plain text. The renderer builds React
// nodes from this tree, so nothing is ever injected as HTML.

export type Inline =
  | { t: "text"; text: string }
  | { t: "strong"; text: string }
  | { t: "link"; href: string; label: string };

export type Block =
  | { type: "p"; inlines: Inline[] }
  | { type: "ul"; items: Inline[][] };

const SAFE_PATH = /^\/(?!\/)[A-Za-z0-9][A-Za-z0-9\-_/]*$/;
const BARE_PATHS = ["/request-access", "/sign-in"];

export function isSafePath(href: string) {
  return SAFE_PATH.test(href);
}

const TOKEN =
  /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w/])(\/(?:request-access|sign-in))(?![\w/-])/g;

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of source.matchAll(TOKEN)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ t: "text", text: source.slice(last, index) });
    if (match[1] !== undefined) {
      out.push({ t: "strong", text: match[1] });
    } else if (match[3] !== undefined) {
      if (isSafePath(match[3])) {
        out.push({ t: "link", href: match[3], label: match[2] });
      } else {
        out.push({ t: "text", text: match[2] });
      }
    } else if (match[4] !== undefined && BARE_PATHS.includes(match[4])) {
      out.push({ t: "link", href: match[4], label: match[4] });
    }
    last = index + match[0].length;
  }
  if (last < source.length) out.push({ t: "text", text: source.slice(last) });
  return out;
}

export function parseSafeMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let list: Inline[][] | null = null;
  const paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: "p", inlines: parseInline(paragraph.join(" ")) });
      paragraph.length = 0;
    }
  };
  const flushList = () => {
    if (list) {
      blocks.push({ type: "ul", items: list });
      list = null;
    }
  };

  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      list ??= [];
      list.push(parseInline(bullet[1]));
    } else if (line === "") {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return blocks;
}
