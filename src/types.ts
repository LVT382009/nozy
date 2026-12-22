export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** Opaque provider state that must be sent back unchanged (Claude thinking, Gemini thought signatures, OpenAI reasoning). */
export type ReasoningBlock =
  | {
      kind: "anthropic";
      blocks: Array<{ type: "thinking"; thinking: string; signature: string } | { type: "redacted_thinking"; data: string }>;
    }
  | { kind: "gemini"; parts: unknown[] }
  | { kind: "openai-responses"; items: unknown[] };

export type Message =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[]; reasoning?: ReasoningBlock[] }
  | { role: "tool"; toolCallId: string; toolName: string; content: string; isError?: boolean };

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export function emptyUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0 };
}

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
  };
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type StopReason = "stop" | "max_tokens" | "step_limit" | "loop_guard" | "cancelled";

export interface ToolResult {
  ok: boolean;
  output: string;
  blocked?: boolean;
}

export type AgentEvent =
  | { type: "text_delta"; text: string }
  | { type: "tool_start"; call: ToolCall }
  | { type: "tool_end"; call: ToolCall; ok: boolean; output: string; durationMs: number; blocked?: boolean }
  | { type: "compaction"; beforeTokens: number; afterTokens: number }
  | { type: "notice"; message: string }
  | { type: "turn_end"; stopReason: StopReason; usage: Usage; text: string };

export function estimateTokens(messages: Message[]): number {
  if (messages.length === 0) return 0;
  return Math.ceil(JSON.stringify(messages).length / 4);
}

export function safeJsonParse(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** Parse tool arguments from the model. Returns an error text when the JSON is not an object. */
export function parseToolArgs(text: string): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  if (text.trim() === "") return { ok: true, args: {} };
  try {
    const value = JSON.parse(text) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) return { ok: true, args: value as Record<string, unknown> };
    return { ok: false, error: "Tool arguments must be a JSON object." };
  } catch (error) {
    return { ok: false, error: `Tool arguments are not valid JSON: ${(error as Error).message}` };
  }
}
