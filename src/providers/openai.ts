import type { Message, ToolCall } from "../types.ts";
import { ProviderError } from "../errors.ts";
import type { ProviderConfig } from "../config.ts";
import { parseSSE } from "./sse.ts";
import { fetchWithRetry, headersJson, joinUrl, parseArgsObject, type Provider, type ProviderRequest, type ProviderResponse, type ProviderStreamEvent } from "./index.ts";

interface OpenAIToolDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface OpenAIChunk {
  choices?: Array<{
    delta?: { content?: string | null; tool_calls?: OpenAIToolDelta[] };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

function toOpenAIMessages(system: string, messages: Message[]): unknown[] {
  const out: unknown[] = [];
  if (system.trim() !== "") out.push({ role: "system", content: system });
  for (const message of messages) {
    if (message.role === "user") {
      out.push({ role: "user", content: message.content });
    } else if (message.role === "assistant") {
      const toolCalls = message.toolCalls ?? [];
      out.push({
        role: "assistant",
        content: message.content === "" ? null : message.content,
        ...(toolCalls.length > 0
          ? {
              tool_calls: toolCalls.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
      });
    } else {
      out.push({ role: "tool", tool_call_id: message.toolCallId, content: message.content });
    }
  }
  return out;
}

export function createOpenAIProvider(config: ProviderConfig, apiKey: string): Provider {
  return {
    async stream(request: ProviderRequest, emit: (event: ProviderStreamEvent) => void): Promise<ProviderResponse> {
      const url = joinUrl(config.baseUrl, "/chat/completions");
      const headers = headersJson(apiKey ? { authorization: `Bearer ${apiKey}` } : {});
      const body: Record<string, unknown> = {
        model: request.model,
        stream: true,
        stream_options: { include_usage: true },
        messages: toOpenAIMessages(request.system, request.messages),
      };
      if (request.tools.length > 0) {
        body.tools = request.tools.map((tool) => ({
          type: "function",
          function: { name: tool.name, description: tool.description, parameters: tool.parameters },
        }));
        body.tool_choice = "auto";
      }
      if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;

      const response = await fetchWithRetry(url, { method: "POST", headers, body: JSON.stringify(body) }, request.signal);
      if (!response.body) throw new ProviderError("Provider returned an empty stream.");

      let text = "";
      let finishReason: string | null = null;
      let inputTokens = 0;
      let outputTokens = 0;
      const partialCalls = new Map<number, { id: string; name: string; args: string }>();

      for await (const message of parseSSE(response.body)) {
        if (message.data.trim() === "[DONE]") break;
        let chunk: OpenAIChunk;
        try {
          chunk = JSON.parse(message.data) as OpenAIChunk;
        } catch {
          continue;
        }
        if (chunk.error) throw new ProviderError(`Provider error: ${chunk.error.message ?? "unknown"}`, 500);
        if (chunk.usage) {
          inputTokens = chunk.usage.prompt_tokens ?? inputTokens;
          outputTokens = chunk.usage.completion_tokens ?? outputTokens;
        }
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const delta = choice.delta;
        if (delta?.content) {
          text += delta.content;
          emit({ type: "text_delta", text: delta.content });
        }
        for (const toolDelta of delta?.tool_calls ?? []) {
          const index = toolDelta.index ?? 0;
          const current = partialCalls.get(index) ?? { id: `call_${index}`, name: "", args: "" };
          if (toolDelta.id) current.id = toolDelta.id;
          if (toolDelta.function?.name) current.name += toolDelta.function.name;
          if (toolDelta.function?.arguments) current.args += toolDelta.function.arguments;
          partialCalls.set(index, current);
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }

      const toolCalls: ToolCall[] = [...partialCalls.entries()]
        .sort((a, b) => a[0] - b[0])
        .filter(([, call]) => call.name !== "")
        .map(([, call]) => ({ id: call.id, name: call.name, arguments: call.args || "{}" }));

      return {
        text,
        toolCalls,
        usage: { inputTokens, outputTokens },
        stopReason: toolCalls.length > 0 ? "tool_calls" : finishReason === "length" ? "max_tokens" : "stop",
      };
    },
  };
}

export { parseArgsObject };
