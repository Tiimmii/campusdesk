import { GoogleGenAI } from "@google/genai";
import type { Content, FunctionDeclaration, Part } from "@google/genai";

import type {
  ChatMessage,
  ModelEvent,
  ModelPort,
  ModelRequest,
} from "../ports/types.ts";

// Maps the provider-neutral messages to Gemini contents and back. Tool results
// travel as a user turn with functionResponse parts; a tool call keeps its
// thought signature so Gemini accepts it on the next round.
export function toGeminiContents(messages: ChatMessage[]): Content[] {
  return messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: message.parts.map((part): Part => {
      if (part.type === "text") return { text: part.text };
      if (part.type === "tool_call") {
        const signature = part.providerMeta?.thoughtSignature;
        return {
          functionCall: { id: part.id, name: part.name, args: part.args },
          ...(typeof signature === "string"
            ? { thoughtSignature: signature }
            : {}),
        };
      }
      return {
        functionResponse: {
          id: part.id,
          name: part.name,
          response: { output: part.result },
        },
      };
    }),
  }));
}

export function createGeminiModel(config: {
  apiKey: string;
  model: string;
}): ModelPort {
  const ai = new GoogleGenAI({ apiKey: config.apiKey });

  return {
    async *stream(request: ModelRequest): AsyncIterable<ModelEvent> {
      const functionDeclarations: FunctionDeclaration[] = request.tools.map(
        (tool) => ({
          name: tool.name,
          description: tool.description,
          parametersJsonSchema: tool.parameters,
        }),
      );

      const response = await ai.models.generateContentStream({
        model: config.model,
        contents: toGeminiContents(request.messages),
        config: {
          systemInstruction: request.system,
          maxOutputTokens: request.maxOutputTokens,
          abortSignal: request.signal,
          ...(functionDeclarations.length > 0
            ? { tools: [{ functionDeclarations }] }
            : {}),
        },
      });

      let inputTokens = 0;
      let outputTokens = 0;
      let callCounter = 0;

      for await (const chunk of response) {
        const parts = chunk.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.thought) continue;
          if (part.functionCall?.name) {
            callCounter += 1;
            yield {
              type: "tool_call",
              id: part.functionCall.id ?? `call-${callCounter}`,
              name: part.functionCall.name,
              args: (part.functionCall.args ?? {}) as Record<string, unknown>,
              ...(part.thoughtSignature
                ? { providerMeta: { thoughtSignature: part.thoughtSignature } }
                : {}),
            };
          } else if (typeof part.text === "string" && part.text.length > 0) {
            yield { type: "text", text: part.text };
          }
        }
        if (chunk.usageMetadata) {
          inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
          outputTokens =
            chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
        }
      }

      yield { type: "done", inputTokens, outputTokens };
    },
  };
}
