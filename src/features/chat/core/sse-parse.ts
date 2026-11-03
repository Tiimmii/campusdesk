import type { SseEvent } from "../ports/types.ts";

// Incremental parser for the frames encodeSse writes. Feed it each decoded
// chunk; it returns the complete events and the unfinished remainder.
export function parseSseChunk(buffer: string): {
  events: SseEvent[];
  rest: string;
} {
  const events: SseEvent[] = [];
  let rest = buffer;
  for (;;) {
    const end = rest.indexOf("\n\n");
    if (end === -1) break;
    const frame = rest.slice(0, end);
    rest = rest.slice(end + 2);
    let name = "";
    let data = "";
    for (const line of frame.split("\n")) {
      if (line.startsWith("event: ")) name = line.slice(7);
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    if (!name || !data) continue;
    try {
      events.push({ event: name, data: JSON.parse(data) } as SseEvent);
    } catch {
      // A malformed frame is dropped, not fatal.
    }
  }
  return { events, rest };
}
