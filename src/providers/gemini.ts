import type { Message, ReasoningBlock, ToolCall } from "../types.ts";
import { ProviderError } from "../errors.ts";
import type { ProviderConfig } from "../config.ts";
import { parseSSE } from "./sse.ts";
import { fetchWithRetry, headersJson, joinUrl, parseArgsObject, type Provider, type ProviderRequest, type ProviderResponse, type ProviderStreamEvent } from "./index.ts";

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name?: string; args?: Record<string, unknown>; id?: string };
}

function toGeminiContents(messages: Message[], toolNamesById: Map<string, string>): unknown[] {
  const out: Array<{ role: string; parts: unknown[] }> = [];
  const append = (role: string, part: unknown): void => {
    const previous = out[out.length - 1];
    if (previous && previous.role === role) previous.parts.push(part);
    else out.push({ role, parts: [part] });
  };

  for (const message of messages) {
    if (message.role === "user") {
      append("user", { text: message.content });
    } else if (message.role === "assistant") {
      // Send the model's own parts back exactly as received (thought signatures stay in place).
      const raw = (message.reasoning ?? []).find((r): r is Extract<ReasoningBlock, { kind: "gemini" }> => r.kind === "gemini");
      if (raw && raw.parts.length > 0) {
        for (const part of raw.parts) append("model", part);
        continue;
      }
      if (message.content.trim() !== "") append("model", { text: message.content });
      for (const call of message.toolCalls ?? []) {
        append("model", { functionCall: { name: call.name, args: parseArgsObject(call.arguments) } });
      }
      if (message.content.trim() === "" && (message.toolCalls ?? []).length === 0) append("model", { text: "" });
    } else {
      const name = toolNamesById.get(message.toolCallId) ?? message.toolName;
      append("user", { functionResponse: { name, response: { result: message.content } } });
    }
  }
  return out;
}

interface GeminiChunk {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  error?: { message?: string };
}

export function createGeminiProvider(config: ProviderConfig, apiKey: string): Provider {
  return {
    async stream(request: ProviderRequest, emit: (event: ProviderStreamEvent) => void): Promise<ProviderResponse> {
      const url = `${joinUrl(config.baseUrl, `/models/${encodeURIComponent(request.model)}:streamGenerateContent`)}?alt=sse`;
      const headers = headersJson(apiKey ? { "x-goog-api-key": apiKey } : {});
      const toolNamesById = new Map<string, string>();
      for (const message of request.messages) {
        if (message.role === "assistant") {
          for (const call of message.toolCalls ?? []) toolNamesById.set(call.id, call.name);
        }
      }
      const body: Record<string, unknown> = {
        contents: toGeminiContents(request.messages, toolNamesById),
      };
      if (request.system.trim() !== "") body.systemInstruction = { parts: [{ text: request.system }] };
      if (request.tools.length > 0) {
        body.tools = [
          {
            functionDeclarations: request.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            })),
          },
        ];
      }
      if (request.maxTokens !== undefined) body.generationConfig = { maxOutputTokens: request.maxTokens };

      const response = await fetchWithRetry(url, { method: "POST", headers, body: JSON.stringify(body) }, request.signal);
      if (!response.body) throw new ProviderError("Provider returned an empty stream.");

      let text = "";
      let finishReason = "";
      let inputTokens = 0;
      let outputTokens = 0;
      const toolCalls: ToolCall[] = [];
      const rawParts: GeminiPart[] = [];
      let callCounter = 0;

      for await (const message of parseSSE(response.body)) {
        if (message.data.trim() === "[DONE]") break;
        let chunk: GeminiChunk;
        try {
          chunk = JSON.parse(message.data) as GeminiChunk;
        } catch {
          continue;
        }
        if (chunk.error) throw new ProviderError(`Provider error: ${chunk.error.message ?? "unknown"}`, 500);
        if (chunk.usageMetadata) {
          inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
          outputTokens = chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
        }
        const candidate = chunk.candidates?.[0];
        if (!candidate) continue;
        for (const part of candidate.content?.parts ?? []) {
          // Keep every part (including thought parts and thoughtSignature) for the next request.
          rawParts.push({ ...part });
          if (part.functionCall?.name) {
            callCounter += 1;
            toolCalls.push({
              id: `gemini_${callCounter}`,
              name: part.functionCall.name,
              arguments: JSON.stringify(part.functionCall.args ?? {}),
            });
          } else if (part.text && !part.thought) {
            text += part.text;
            emit({ type: "text_delta", text: part.text });
          }
        }
        if (candidate.finishReason) finishReason = candidate.finishReason;
      }

      const reasoning: ReasoningBlock[] = rawParts.length > 0 ? [{ kind: "gemini", parts: rawParts }] : [];
      return {
        text,
        toolCalls,
        ...(reasoning.length > 0 ? { reasoning } : {}),
        usage: { inputTokens, outputTokens },
        stopReason: finishReason === "MAX_TOKENS" ? "max_tokens" : toolCalls.length > 0 ? "tool_calls" : "stop",
      };
    },
  };
}
