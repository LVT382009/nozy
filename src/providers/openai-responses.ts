import type { Message, ReasoningBlock, ToolCall } from "../types.ts";
import { ProviderError } from "../errors.ts";
import type { ProviderConfig } from "../config.ts";
import { parseSSE } from "./sse.ts";
import { fetchWithRetry, headersJson, joinUrl, type Provider, type ProviderRequest, type ProviderResponse, type ProviderStreamEvent } from "./index.ts";

/**
 * OpenAI Responses API adapter. Required for tool calling on GPT-6.3 Astra.
 * Reasoning items (with encrypted_content) are captured and sent back unchanged.
 */

interface ResponsesItem {
  type?: string;
  id?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  encrypted_content?: string | null;
  [key: string]: unknown;
}

interface ResponsesEvent {
  type?: string;
  delta?: string;
  item?: ResponsesItem;
  item_id?: string;
  output_index?: number;
  arguments?: string;
  response?: {
    status?: string;
    incomplete_details?: { reason?: string } | null;
    usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
  };
  error?: { message?: string };
  message?: string;
}

function toResponsesInput(messages: Message[]): unknown[] {
  const items: unknown[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      items.push({ role: "user", content: message.content });
    } else if (message.role === "assistant") {
      for (const block of message.reasoning ?? []) {
        if (block.kind !== "openai-responses") continue;
        for (const item of block.items) items.push(item);
      }
      if (message.content !== "") items.push({ role: "assistant", content: message.content });
      for (const call of message.toolCalls ?? []) {
        items.push({ type: "function_call", call_id: call.id, name: call.name, arguments: call.arguments });
      }
    } else {
      items.push({ type: "function_call_output", call_id: message.toolCallId, output: message.content });
    }
  }
  return items;
}

export function createOpenAIResponsesProvider(config: ProviderConfig, apiKey: string): Provider {
  return {
    async stream(request: ProviderRequest, emit: (event: ProviderStreamEvent) => void): Promise<ProviderResponse> {
      const url = joinUrl(config.baseUrl, "/responses");
      const headers = headersJson(apiKey ? { authorization: `Bearer ${apiKey}` } : {});
      const body: Record<string, unknown> = {
        model: request.model,
        instructions: request.system,
        input: toResponsesInput(request.messages),
        stream: true,
        store: false,
        include: ["reasoning.encrypted_content"],
      };
      if (request.tools.length > 0) {
        body.tools = request.tools.map((tool) => ({
          type: "function",
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          strict: false,
        }));
        body.tool_choice = "auto";
      }
      if (request.maxTokens !== undefined) body.max_output_tokens = request.maxTokens;

      const response = await fetchWithRetry(url, { method: "POST", headers, body: JSON.stringify(body) }, request.signal);
      if (!response.body) throw new ProviderError("Provider returned an empty stream.");

      let text = "";
      let status = "completed";
      let incompleteReason: string | undefined;
      let inputTokens = 0;
      let outputTokens = 0;
      let cachedTokens = 0;
      const calls = new Map<number, { id: string; name: string; args: string }>();
      const indexByItemId = new Map<string, number>();
      const reasoningItems: ResponsesItem[] = [];

      for await (const message of parseSSE(response.body)) {
        if (message.data.trim() === "[DONE]") break;
        let event: ResponsesEvent;
        try {
          event = JSON.parse(message.data) as ResponsesEvent;
        } catch {
          continue;
        }
        const type = event.type ?? message.event;
        switch (type) {
          case "response.output_text.delta":
            if (event.delta) {
              text += event.delta;
              emit({ type: "text_delta", text: event.delta });
            }
            break;
          case "response.output_item.added":
          case "response.output_item.done": {
            const item = event.item;
            if (!item) break;
            if (item.type === "function_call") {
              const index = event.output_index ?? calls.size;
              const current = calls.get(index) ?? { id: item.call_id ?? item.id ?? `call_${index}`, name: "", args: "" };
              if (item.call_id ?? item.id) current.id = (item.call_id ?? item.id)!;
              if (item.name) current.name = item.name;
              if (type === "response.output_item.done" && typeof item.arguments === "string" && item.arguments !== "") current.args = item.arguments;
              else if (item.arguments) current.args = item.arguments;
              calls.set(index, current);
              if (item.id) indexByItemId.set(item.id, index);
            } else if (type === "response.output_item.done" && item.type === "reasoning") {
              // encrypted_content is complete only on output_item.done.
              reasoningItems.push(item);
            }
            break;
          }
          case "response.function_call_arguments.delta": {
            const index = event.output_index ?? (event.item_id ? indexByItemId.get(event.item_id) : undefined) ?? 0;
            const current = calls.get(index) ?? { id: `call_${index}`, name: "", args: "" };
            if (event.delta) current.args += event.delta;
            calls.set(index, current);
            break;
          }
          case "response.function_call_arguments.done": {
            const index = event.output_index ?? (event.item_id ? indexByItemId.get(event.item_id) : undefined);
            const current = index !== undefined ? calls.get(index) : undefined;
            if (current && typeof event.arguments === "string") current.args = event.arguments;
            break;
          }
          case "response.completed": {
            const res = event.response;
            status = res?.status ?? status;
            incompleteReason = res?.incomplete_details?.reason ?? incompleteReason;
            inputTokens = res?.usage?.input_tokens ?? inputTokens;
            outputTokens = res?.usage?.output_tokens ?? outputTokens;
            cachedTokens = res?.usage?.input_tokens_details?.cached_tokens ?? cachedTokens;
            break;
          }
          case "response.incomplete": {
            const res = event.response;
            status = res?.status ?? "incomplete";
            incompleteReason = res?.incomplete_details?.reason ?? incompleteReason;
            inputTokens = res?.usage?.input_tokens ?? inputTokens;
            outputTokens = res?.usage?.output_tokens ?? outputTokens;
            break;
          }
          case "response.failed": {
            const err = event.response && (event.response as { error?: { message?: string } }).error;
            throw new ProviderError(`Provider error: ${err?.message ?? "response failed"}`, 500);
          }
          case "error": {
            throw new ProviderError(`Provider error: ${event.error?.message ?? event.message ?? "unknown"}`, 500);
          }
          default:
            break;
        }
      }

      const toolCalls: ToolCall[] = [...calls.entries()]
        .sort((a, b) => a[0] - b[0])
        .filter(([, call]) => call.name !== "")
        .map(([, call]) => ({ id: call.id, name: call.name, arguments: call.args || "{}" }));

      const reasoning: ReasoningBlock[] =
        reasoningItems.length > 0 ? [{ kind: "openai-responses", items: reasoningItems.map((item) => ({ ...item })) }] : [];

      const maxTokens = status === "incomplete" && incompleteReason === "max_output_tokens";
      return {
        text,
        toolCalls,
        ...(reasoning.length > 0 ? { reasoning } : {}),
        usage: { inputTokens, outputTokens, ...(cachedTokens > 0 ? { cacheReadTokens: cachedTokens } : {}) },
        stopReason: maxTokens ? "max_tokens" : toolCalls.length > 0 ? "tool_calls" : "stop",
      };
    },
  };
}
