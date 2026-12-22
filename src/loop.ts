import type { AgentEvent, Message, StopReason, ToolCall, ToolResult, Usage } from "./types.ts";
import { addUsage, emptyUsage, parseToolArgs } from "./types.ts";
import type { Provider } from "./providers/index.ts";
import type { ToolContext, ToolRegistry } from "./tools/index.ts";
import { runTool, toolSpecs } from "./tools/index.ts";
import { compactMessages, shouldCompact } from "./compact.ts";
import { isAbortError } from "./errors.ts";

export const DEFAULT_MAX_STEPS = 20;
export const LOOP_GUARD_LIMIT = 3;

export interface LoopOptions {
  provider: Provider;
  model: string;
  system: string;
  /** Full message list, including the new user message. */
  messages: Message[];
  registry: ToolRegistry;
  /** Tools offered to the model. Default: all tools in the registry. */
  toolFilter?: Set<string>;
  ctx: ToolContext;
  maxSteps?: number;
  contextWindow?: number;
  compactAt?: number;
  signal?: AbortSignal;
  emit: (event: AgentEvent) => void;
  /** Write one session event. */
  record?: (event: Record<string, unknown>) => void;
}

export interface LoopResult {
  messages: Message[];
  stopReason: StopReason;
  usage: Usage;
  text: string;
  toolCalls: number;
  blocked: boolean;
  error?: Error;
}

/** Short one-line description of a tool call for cards and logs. */
export function shortToolCall(call: ToolCall): string {
  let args: Record<string, unknown> = {};
  const parsed = parseToolArgs(call.arguments);
  if (parsed.ok) args = parsed.args;
  const raw = call.name === "bash" ? String(args.command ?? "") : String(args.path ?? args.pattern ?? "");
  return raw.replace(/\s+/g, " ").trim();
}

export async function runLoop(options: LoopOptions): Promise<LoopResult> {
  const { provider, model, system, registry, ctx, emit } = options;
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const messages: Message[] = [...options.messages];
  const record = options.record ?? ((): void => {});
  let usage = emptyUsage();
  let lastText = "";
  let toolCalls = 0;
  let blocked = false;
  let stopReason: StopReason = "stop";
  let repeatSignature = "";
  let repeatCount = 0;

  const aborted = (): boolean => options.signal?.aborted === true;

  for (let step = 1; step <= maxSteps; step++) {
    if (aborted()) {
      stopReason = "cancelled";
      break;
    }

    // Auto-compact at the threshold, before the request grows past the window.
    if (options.contextWindow !== undefined && shouldCompact(messages, options.contextWindow, options.compactAt ?? 0.8)) {
      try {
        const compacted = await compactMessages(provider, model, messages, undefined, options.signal);
        messages.length = 0;
        messages.push(...compacted.messages);
        // Old tool output left the context: make the next read return real content again.
        ctx.readCache.clear();
        record({ type: "compaction", summary: compacted.summary, beforeTokens: compacted.beforeTokens, afterTokens: compacted.afterTokens });
        emit({ type: "compaction", beforeTokens: compacted.beforeTokens, afterTokens: compacted.afterTokens });
      } catch (error) {
        if (isAbortError(error) || aborted()) {
          stopReason = "cancelled";
          break;
        }
        emit({ type: "notice", message: `Compaction failed; keeping the full context. ${(error as Error).message}` });
      }
    }

    const specs = toolSpecs(registry, options.toolFilter);
    let response;
    try {
      response = await provider.stream(
        { model, system, messages, tools: specs, signal: options.signal },
        (event) => emit({ type: "text_delta", text: event.text }),
      );
    } catch (error) {
      if (isAbortError(error) || aborted()) {
        stopReason = "cancelled";
        break;
      }
      return { messages, stopReason, usage, text: lastText, toolCalls, blocked, error: error as Error };
    }

    usage = addUsage(usage, response.usage);
    const text = response.text;
    if (text !== "") lastText = text;
    const reasoning = response.reasoning && response.reasoning.length > 0 ? response.reasoning : undefined;
    const assistant: Message = {
      role: "assistant",
      content: text,
      ...(response.toolCalls.length > 0 ? { toolCalls: response.toolCalls } : {}),
      ...(reasoning ? { reasoning } : {}),
    };
    messages.push(assistant);
    record({
      type: "assistant",
      content: text,
      ...(response.toolCalls.length > 0 ? { toolCalls: response.toolCalls } : {}),
      ...(reasoning ? { reasoning } : {}),
    });

    if (response.stopReason === "max_tokens") {
      stopReason = "max_tokens";
      break;
    }
    if (response.toolCalls.length === 0) {
      stopReason = "stop";
      break;
    }

    let stopAfterTools: StopReason | undefined;
    for (const call of response.toolCalls) {
      const signature = `${call.name}\u0000${call.arguments}`;
      if (signature === repeatSignature) repeatCount += 1;
      else {
        repeatSignature = signature;
        repeatCount = 1;
      }

      if (repeatCount >= LOOP_GUARD_LIMIT) {
        const message = `Loop guard: stopped after ${LOOP_GUARD_LIMIT} identical calls to ${call.name} (${shortToolCall(call).slice(0, 80)}).`;
        emit({ type: "notice", message });
        const repeated: ToolResult = {
          ok: false,
          output: `ERROR: Stopped by loop guard. The same ${call.name} call was requested ${LOOP_GUARD_LIMIT} times in a row.`,
        };
        toolCalls += 1;
        emit({ type: "tool_start", call });
        emit({ type: "tool_end", call, ok: false, output: repeated.output, durationMs: 0 });
        messages.push({ role: "tool", toolCallId: call.id, toolName: call.name, content: repeated.output, isError: true });
        record({ type: "tool_call", id: call.id, name: call.name, arguments: call.arguments });
        record({ type: "tool_result", toolCallId: call.id, toolName: call.name, content: repeated.output, isError: true, durationMs: 0 });
        stopAfterTools = "loop_guard";
        break;
      }

      emit({ type: "tool_start", call });
      record({ type: "tool_call", id: call.id, name: call.name, arguments: call.arguments });
      const parsed = parseToolArgs(call.arguments);
      const started = Date.now();
      let result: ToolResult;
      if (parsed.ok) {
        result = await runTool(registry, call.name, parsed.args, ctx);
      } else {
        result = { ok: false, output: `ERROR: ${parsed.error}` };
      }
      const durationMs = Date.now() - started;
      toolCalls += 1;
      if (result.blocked) blocked = true;
      messages.push({ role: "tool", toolCallId: call.id, toolName: call.name, content: result.output, isError: !result.ok });
      record({
        type: "tool_result",
        toolCallId: call.id,
        toolName: call.name,
        content: result.output,
        isError: !result.ok,
        ...(result.blocked ? { blocked: true } : {}),
        durationMs,
      });
      emit({ type: "tool_end", call, ok: result.ok, output: result.output, durationMs, ...(result.blocked ? { blocked: true } : {}) });

      if (aborted()) {
        stopReason = "cancelled";
        stopAfterTools = "cancelled";
        break;
      }
    }

    if (stopAfterTools) {
      stopReason = stopAfterTools;
      break;
    }
    if (step === maxSteps) {
      stopReason = "step_limit";
      break;
    }
  }

  return { messages, stopReason, usage, text: lastText, toolCalls, blocked };
}
