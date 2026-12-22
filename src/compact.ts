import type { Message } from "./types.ts";
import { estimateTokens } from "./types.ts";
import type { Provider } from "./providers/index.ts";

export const COMPACTION_PROMPT = `Summarize the conversation below for a coding agent.
Keep: goals, decisions, files changed, commands run, errors and fixes, and open tasks.
Drop: repeated tool output, long logs, and finished exploration.
Write plain text, not JSON. Keep it under 800 words.`;

export interface CompactResult {
  summary: string;
  messages: Message[];
  beforeTokens: number;
  afterTokens: number;
}

/** Ask the model for a summary, then keep the summary and the last two user turns. */
export async function compactMessages(
  provider: Provider,
  model: string,
  messages: Message[],
  focus: string | undefined,
  signal?: AbortSignal,
): Promise<CompactResult> {
  const beforeTokens = estimateTokens(messages);
  const keepFrom = findKeepIndex(messages, 2);
  const old = messages.slice(0, keepFrom);
  const kept = messages.slice(keepFrom);
  if (old.length === 0) {
    return { summary: "", messages, beforeTokens, afterTokens: beforeTokens };
  }

  const transcript = old
    .map((m) => {
      if (m.role === "assistant") {
        return `Assistant: ${m.content}${m.toolCalls ? ` [tools: ${m.toolCalls.map((c) => `${c.name}(${c.arguments.slice(0, 300)})`).join(", ")}]` : ""}`;
      }
      if (m.role === "tool") return `Tool ${m.toolName}${m.isError ? " (error)" : ""}: ${m.content.slice(0, 2000)}`;
      return `User: ${m.content}`;
    })
    .join("\n");
  const focusLine = focus && focus.trim() !== "" ? `\nFocus on: ${focus.trim()}` : "";

  const response = await provider.stream(
    {
      model,
      system: COMPACTION_PROMPT,
      messages: [{ role: "user", content: `Conversation to summarize:\n\n${transcript}${focusLine}` }],
      tools: [],
      signal,
    },
    () => {},
  );
  const summary = response.text.trim();
  if (summary === "") throw new Error("The model returned an empty summary.");
  const summaryMessage: Message = { role: "user", content: `Conversation summary (compacted):\n${summary}` };
  const rebuilt = [summaryMessage, ...kept];
  const afterTokens = estimateTokens(rebuilt);
  return { summary, messages: rebuilt, beforeTokens, afterTokens };
}

/**
 * First message index to keep. The cut is always at a user-turn boundary, so an
 * assistant tool call never gets split from its tool results.
 * - 3+ user turns: keep the last 2 user turns.
 * - 2 user turns: keep the current turn and summarize the older one.
 * - 1 user turn: keep the in-flight tool call and its results, or the final
 *   answer; summarize the rest of the turn.
 */
export function findKeepIndex(messages: Message[], userTurns: number): number {
  const userIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]?.role === "user") userIndices.push(i);
  }
  if (userIndices.length >= userTurns + 1) return userIndices[userIndices.length - userTurns]!;
  if (userIndices.length === userTurns) return userIndices[userIndices.length - 1]!;

  // One user turn (or none): find the in-flight tool pair at the end.
  let j = messages.length - 1;
  while (j >= 0 && messages[j]?.role === "tool") j -= 1;
  const candidate = messages[j];
  if (j >= 0 && candidate?.role === "assistant" && (candidate.toolCalls?.length ?? 0) > 0) return j;
  // A finished turn: keep only the final answer.
  const last = messages[messages.length - 1];
  if (messages.length > 1 && last?.role === "assistant") return messages.length - 1;
  return 0;
}

export function shouldCompact(messages: Message[], contextWindow: number, threshold = 0.8): boolean {
  return contextWindow > 0 && estimateTokens(messages) >= Math.floor(contextWindow * threshold);
}
