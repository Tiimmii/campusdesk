import type { SseEvent } from "../ports/types.ts";

export function encodeSse(event: SseEvent): string {
  return `event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
}

export function sseStream(
  events: AsyncIterable<SseEvent>,
  onCancel?: () => void,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator = events[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await iterator.next();
      if (done) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(encodeSse(value)));
    },
    async cancel() {
      onCancel?.();
      await iterator.return?.(undefined);
    },
  });
}
