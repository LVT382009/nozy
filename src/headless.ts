import type { AgentRuntime } from "./runtime.ts";
import type { AgentEvent, Usage } from "./types.ts";
import { NozyError, EXIT, isAbortError } from "./errors.ts";

export type OutputFormat = "text" | "json" | "jsonl";

export interface HeadlessOutput {
  write(text: string): void;
  writeError(text: string): void;
}

export function stopReasonExitCode(stopReason: string, blocked: boolean): number {
  if (stopReason === "step_limit") return EXIT.stepLimit;
  if (stopReason === "loop_guard") return EXIT.loopGuard;
  if (stopReason === "cancelled") return EXIT.cancelled;
  if (stopReason === "max_tokens") return EXIT.failure;
  return blocked ? EXIT.blocked : EXIT.ok;
}

interface HeadlessSummary {
  ok: boolean;
  text: string;
  stopReason: string;
  sessionId: string;
  model: string;
  provider: string;
  usage: Usage;
  toolCalls: number;
  exitCode: number;
  error?: string;
}

/**
 * Run one prompt in headless mode and print the result.
 * Returns the process exit code.
 */
export async function runHeadless(
  runtime: AgentRuntime,
  prompt: string,
  format: OutputFormat,
  signal: AbortSignal | undefined,
  out: HeadlessOutput,
): Promise<number> {
  const jsonl = (event: Record<string, unknown>): void => {
    if (format === "jsonl") out.write(`${JSON.stringify(event)}\n`);
  };

  let blocked = false;
  const onEvent = (event: AgentEvent): void => {
    if (event.type === "tool_end" && event.blocked) blocked = true;
    if (format === "jsonl") {
      if (event.type === "text_delta") jsonl({ type: "text_delta", text: event.text });
      else if (event.type === "tool_start") jsonl({ type: "tool_start", name: event.call.name, id: event.call.id, arguments: event.call.arguments });
      else if (event.type === "tool_end") jsonl({ type: "tool_end", name: event.call.name, id: event.call.id, ok: event.ok, blocked: event.blocked === true, durationMs: event.durationMs, output: event.output.slice(0, 2000) });
      else if (event.type === "compaction") jsonl({ type: "compaction", beforeTokens: event.beforeTokens, afterTokens: event.afterTokens });
      else if (event.type === "notice") jsonl({ type: "notice", message: event.message });
    } else if (event.type === "notice" && format === "text") {
      out.writeError(`note: ${event.message}\n`);
    }
  };

  try {
    const result = await runtime.turn(prompt, onEvent, signal);
    if (result.error) throw result.error;
    const exitCode = stopReasonExitCode(result.stopReason, blocked || result.blocked);
    const summary: HeadlessSummary = {
      ok: exitCode === 0,
      text: result.text,
      stopReason: result.stopReason,
      sessionId: runtime.session.id,
      model: runtime.resolved.model.id,
      provider: runtime.resolved.providerName,
      usage: result.usage,
      toolCalls: result.toolCalls,
      exitCode,
      ...(result.stopReason === "max_tokens" ? { error: "Answer was cut at the max token limit." } : {}),
    };
    if (format === "text") {
      if (result.text !== "") out.write(result.text.endsWith("\n") ? result.text : `${result.text}\n`);
      if (result.stopReason === "max_tokens") out.writeError("ERROR: Answer was cut at the max token limit. Raise the limit or ask Nozy to continue.\n");
      else if (result.stopReason === "step_limit") out.writeError(`ERROR: Step limit reached (${runtime.maxSteps} steps). Work is not done.\n`);
      else if (result.stopReason === "loop_guard") out.writeError("ERROR: Loop guard stopped the turn after 3 identical tool calls.\n");
      else if (result.stopReason === "cancelled") out.writeError("Cancelled.\n");
    } else if (format === "json") {
      out.write(`${JSON.stringify(summary)}\n`);
    } else {
      jsonl({ type: "done", ...summary });
    }
    return exitCode;
  } catch (error) {
    const cancelled = isAbortError(error) || signal?.aborted === true;
    const nozy = error instanceof NozyError ? error : undefined;
    const message = cancelled ? "Cancelled by the user." : (error as Error).message;
    const code = cancelled ? "CANCELLED" : (nozy?.code ?? "RUNTIME_ERROR");
    const exitCode = cancelled ? EXIT.cancelled : (nozy?.exitCode ?? EXIT.failure);
    if (format === "jsonl") {
      jsonl({ type: "error", error: true, code, message, suggestion: nozy?.suggestion ?? "", exitCode });
    } else if (format === "json") {
      out.write(`${JSON.stringify({ ok: false, error: message, code, suggestion: nozy?.suggestion ?? "", sessionId: runtime.session.id, model: runtime.resolved.model.id, provider: runtime.resolved.providerName, exitCode })}\n`);
    }
    out.writeError(cancelled ? "Cancelled.\n" : `ERROR: ${message}${nozy?.suggestion ? `\nNext step: ${nozy.suggestion}` : ""}\n`);
    return exitCode;
  }
}
