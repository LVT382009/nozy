import type { Message, ReasoningBlock, ToolCall } from "../types.ts";
import { ProviderError } from "../errors.ts";
import type { ProviderConfig } from "../config.ts";
import { parseSSE } from "./sse.ts";
import { fetchWithRetry, headersJson, joinUrl, parseArgsObject, type Provider, type ProviderRequest, type ProviderResponse, type ProviderStreamEvent } from "./index.ts";

type AnthropicThinkingBlock = { type: "thinking"; thinking: string; signature: string } | { type: "redacted_thinking"; data: string };

function toAnthropicMessages(messages: Message[]): unknown[] {
  const out: unknown[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const previous = out[out.length - 1] as { role?: string; content?: unknown } | undefined;
      if (previous?.role === "user" && Array.isArray(previous.content)) {
        previous.content.push({ type: "text", text: message.content });
      } else {
        out.push({ role: "user", content: message.content });
      }
    } else if (message.role === "assistant") {
      const blocks: unknown[] = [];
      // Thinking blocks must go back unchanged, in order, before text and tool_use.
      for (const reasoning of message.reasoning ?? []) {
        if (reasoning.kind !== "anthropic") continue;
        for (const block of reasoning.blocks) blocks.push({ ...block });
      }
      if (message.content.trim() !== "") blocks.push({ type: "text", text: message.content });
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: "tool_use", id: call.id, name: call.name, input: parseArgsObject(call.arguments) });
      }
      out.push({ role: "assistant", content: blocks.length > 0 ? blocks : "" });
    } else {
      const toolResult = {
        type: "tool_result",
        tool_use_id: message.toolCallId,
        content: message.content,
        ...(message.isError ? { is_error: true } : {}),
      };
      const previous = out[out.length - 1] as { role?: string; content?: unknown } | undefined;
      if (previous?.role === "user" && Array.isArray(previous.content)) {
        previous.content.push(toolResult);
      } else {
        out.push({ role: "user", content: [toolResult] });
      }
    }
  }
  return out;
}

interface AnthropicEvent {
  type?: string;
  index?: number;
  message?: { usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
  content_block?: { type?: string; id?: string; name?: string; text?: string; data?: string };
  delta?: { type?: string; text?: string; partial_json?: string; thinking?: string; signature?: string; stop_reason?: string };
  usage?: { output_tokens?: number };
  error?: { message?: string; type?: string };
}

interface AnthropicBlock {
  kind: "text" | "tool" | "thinking" | "redacted" | "other";
  id: string;
  name: string;
  args: string;
  thinking: string;
  signature: string;
  data: string;
}

export function createAnthropicProvider(config: ProviderConfig, apiKey: string): Provider {
  return {
    async stream(request: ProviderRequest, emit: (event: ProviderStreamEvent) => void): Promise<ProviderResponse> {
      const url = joinUrl(config.baseUrl, "/messages");
      const headers = headersJson({
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      });
      const body: Record<string, unknown> = {
        model: request.model,
        max_tokens: request.maxTokens ?? 8192,
        system: request.system,
        messages: toAnthropicMessages(request.messages),
        stream: true,
      };
      if (request.tools.length > 0) {
        body.tools = request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.parameters,
        }));
      }

      const response = await fetchWithRetry(url, { method: "POST", headers, body: JSON.stringify(body) }, request.signal);
      if (!response.body) throw new ProviderError("Provider returned an empty stream.");

      let text = "";
      let stopReason: string | undefined;
      let inputTokens = 0;
      let outputTokens = 0;
      let cacheReadTokens = 0;
      let cacheWriteTokens = 0;
      const blocks = new Map<number, AnthropicBlock>();
      const empty = (kind: AnthropicBlock["kind"]): AnthropicBlock => ({ kind, id: "", name: "", args: "", thinking: "", signature: "", data: "" });

      for await (const message of parseSSE(response.body)) {
        let event: AnthropicEvent;
        try {
          event = JSON.parse(message.data) as AnthropicEvent;
        } catch {
          continue;
        }
        const type = event.type ?? message.event;
        if (type === "error") {
          throw new ProviderError(`Provider error: ${event.error?.message ?? "unknown"}`, 500);
        }
        if (type === "message_start") {
          inputTokens = event.message?.usage?.input_tokens ?? inputTokens;
          cacheReadTokens = event.message?.usage?.cache_read_input_tokens ?? cacheReadTokens;
          cacheWriteTokens = event.message?.usage?.cache_creation_input_tokens ?? cacheWriteTokens;
          outputTokens = event.message?.usage?.output_tokens ?? outputTokens;
        } else if (type === "content_block_start") {
          const index = event.index ?? 0;
          const blockType = event.content_block?.type;
          if (blockType === "tool_use") {
            blocks.set(index, { ...empty("tool"), id: event.content_block?.id ?? `toolu_${index}`, name: event.content_block?.name ?? "" });
          } else if (blockType === "text") {
            blocks.set(index, empty("text"));
          } else if (blockType === "thinking") {
            blocks.set(index, empty("thinking"));
          } else if (blockType === "redacted_thinking") {
            blocks.set(index, { ...empty("redacted"), data: event.content_block?.data ?? "" });
          } else {
            blocks.set(index, empty("other"));
          }
        } else if (type === "content_block_delta") {
          const index = event.index ?? 0;
          const block = blocks.get(index);
          if (event.delta?.type === "text_delta" && event.delta.text) {
            text += event.delta.text;
            emit({ type: "text_delta", text: event.delta.text });
          } else if (event.delta?.type === "input_json_delta" && block?.kind === "tool" && event.delta.partial_json) {
            block.args += event.delta.partial_json;
          } else if (event.delta?.type === "thinking_delta" && block?.kind === "thinking" && event.delta.thinking) {
            block.thinking += event.delta.thinking;
          } else if (event.delta?.type === "signature_delta" && block?.kind === "thinking" && event.delta.signature) {
            block.signature += event.delta.signature;
          }
        } else if (type === "message_delta") {
          if (event.delta?.stop_reason) stopReason = event.delta.stop_reason;
          if (event.usage?.output_tokens !== undefined) outputTokens = event.usage.output_tokens;
        }
      }

      const ordered = [...blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, block]) => block);
      const toolCalls: ToolCall[] = ordered
        .filter((block) => block.kind === "tool" && block.name !== "")
        .map((block) => ({ id: block.id, name: block.name, arguments: block.args || "{}" }));

      // Keep thinking and redacted_thinking blocks verbatim, with their signatures.
      const thinking: AnthropicThinkingBlock[] = [];
      for (const block of ordered) {
        if (block.kind === "thinking" && (block.signature !== "" || block.thinking !== "")) {
          thinking.push({ type: "thinking", thinking: block.thinking, signature: block.signature });
        } else if (block.kind === "redacted") {
          thinking.push({ type: "redacted_thinking", data: block.data });
        }
      }
      const reasoning: ReasoningBlock[] = thinking.length > 0 ? [{ kind: "anthropic", blocks: thinking }] : [];

      return {
        text,
        toolCalls,
        ...(reasoning.length > 0 ? { reasoning } : {}),
        usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
        stopReason: stopReason === "max_tokens" ? "max_tokens" : toolCalls.length > 0 || stopReason === "tool_use" ? "tool_calls" : "stop",
      };
    },
  };
}
