import type {
  ChatMessage,
  ModelEvent,
  ModelPort,
  ModelRequest,
} from "../ports/types.ts";

// A local stand-in for the real model, selected with CHAT_PROVIDER=fake and
// refused in production (model-factory). It lets the UI be walked end to end
// with no API key: it answers from the <reference> block, calls the
// request-access tool when asked how to start, and streams word by word.
function lastText(message: ChatMessage | undefined) {
  return (
    message?.parts.find((p) => p.type === "text") as
      | { text: string }
      | undefined
  )?.text;
}

function pickSchoolTool(asked: string, request: ModelRequest) {
  const has = (name: string) => request.tools.some((t) => t.name === name);
  const pairs: [RegExp, string[]][] = [
    [/attendance|absent|present/i, ["get_attendance_summary"]],
    [/term|calendar|session|holiday/i, ["get_school_calendar"]],
    [/find|who is|look up|search/i, ["find_person"]],
    [/scheduled|status|draft/i, ["get_assessment_status"]],
    [/mark|script|grade/i, ["get_marking_queue"]],
    [
      /fee|owe|owing|paid|pay/i,
      ["get_unpaid_fees", "get_my_fees", "get_children_fees"],
    ],
    [/result|doing|score|how did/i, ["get_my_results", "get_children_results"]],
    [/exam|quiz|open|sit/i, ["get_open_assessments"]],
  ];
  for (const [pattern, names] of pairs) {
    if (!pattern.test(asked)) continue;
    const found = names.find(has);
    if (found) return found;
  }
  return null;
}

function personArgs(asked: string) {
  const match = /(?:find|who is|look up|search(?: for)?)\s+(.+?)\??$/i.exec(
    asked,
  );
  return match ? { name: match[1].trim() } : {};
}

function summariseResult(result: unknown) {
  const r = result as {
    error?: string;
    count?: number;
    items?: Record<string, unknown>[];
  };
  if ((result as { path?: string })?.path)
    return "To get started, open the request access page and fill in your school's details. The team reviews each request and follows up. You can go straight to /request-access.";
  if (r?.error) return "Your role doesn't include that, so I can't look it up.";
  if (!r?.items || r.items.length === 0) return "I found nothing for that.";
  const lines = r.items.slice(0, 5).map(
    (item) =>
      "- " +
      Object.entries(item)
        .map(([k, v]) => `${k}: ${v}`)
        .join(", "),
  );
  return `Found ${r.count}:\n${lines.join("\n")}`;
}

// Messages containing [fail-once] fail on their first attempt only, so the
// retry path can be exercised in a browser.
const failedOnce = new Set<string>();

export function createDevModel(delayMs = 30): ModelPort {
  return {
    async *stream(request: ModelRequest): AsyncIterable<ModelEvent> {
      const last = request.messages[request.messages.length - 1];
      const lastText0 = lastText(last) ?? "";
      if (/\[fail-once\]/.test(lastText0) && !failedOnce.has(lastText0)) {
        failedOnce.add(lastText0);
        throw new Error("dev model: simulated failure");
      }
      const toolResult = last?.parts.find((p) => p.type === "tool_result");
      const full = lastText(last) ?? "";
      const asked = full.replace(/<reference>[\s\S]*?<\/reference>\s*/, "");
      let answer: string;
      let call: ModelEvent | null = null;

      if (toolResult && toolResult.type === "tool_result") {
        answer = summariseResult(toolResult.result);
      } else if (toolResult) {
        answer =
          "To get started, open the request access page and fill in your school's details. The team reviews each request and follows up. You can go straight to /request-access.";
      } else if (pickSchoolTool(asked, request)) {
        call = {
          type: "tool_call",
          id: "dev-2",
          name: pickSchoolTool(asked, request)!,
          args: personArgs(asked),
        };
        answer = "";
      } else if (
        /request access|get started|sign up|get my school/i.test(asked) &&
        request.tools.some((t) => t.name === "request_access_path")
      ) {
        call = {
          type: "tool_call",
          id: "dev-1",
          name: "request_access_path",
          args: {},
        };
        answer = "";
      } else {
        const reference = /<reference>\n([\s\S]*?)\n<\/reference>/.exec(full);
        answer = reference
          ? `From our docs: ${reference[1].split("\n").slice(1).join(" ").split(". ").slice(0, 2).join(". ")}`
          : "I don't have that. You can request access at /request-access and the team will follow up.";
      }

      if (call) {
        yield call;
      } else {
        for (const word of answer.split(" ")) {
          if (request.signal?.aborted) {
            const abort = new Error("aborted");
            abort.name = "AbortError";
            throw abort;
          }
          await new Promise((r) => setTimeout(r, delayMs));
          yield { type: "text", text: `${word} ` };
        }
      }
      yield {
        type: "done",
        inputTokens: 120,
        outputTokens: answer.split(" ").length,
      };
    },
  };
}
