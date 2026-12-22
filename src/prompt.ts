import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "./types.ts";

export const SYSTEM_PROMPT = `You are Nozy, a small and careful terminal coding agent.
You work in the user's workspace and can read, write, and edit files, search code, and run shell commands.
Be concise. Explain what you are doing before risky actions.
Use tools when needed. Read before you edit.
Prefer small, correct changes. Do not add features the user did not ask for.
When a command fails, read the error and fix the cause instead of repeating it.
Keep file paths relative to the workspace.
Never commit or push unless the user asks.
If you cannot proceed, say what is missing.`;

export const PLAN_MODE_NOTE = `Plan mode is on. You may only read, search, and inspect. Do not write, edit, or run shell commands. Make a short plan and tell the user what you would change.`;

const CONTEXT_CAP = 20_000;

function readCapped(path: string): string | undefined {
  try {
    const content = readFileSync(path, "utf8").trim();
    if (content === "") return undefined;
    return content.length > CONTEXT_CAP ? `${content.slice(0, CONTEXT_CAP)}\n... (truncated at ${CONTEXT_CAP} characters)` : content;
  } catch {
    return undefined;
  }
}

/** Load AGENTS.md (or CLAUDE.md when AGENTS.md is missing) and .nozy/INSTRUCTIONS.md. */
export function loadContextFiles(cwd: string): string[] {
  const out: string[] = [];
  const agents = join(cwd, "AGENTS.md");
  const claude = join(cwd, "CLAUDE.md");
  const primary = existsSync(agents) ? agents : existsSync(claude) ? claude : undefined;
  if (primary) {
    const content = readCapped(primary);
    if (content) out.push(`# ${primary === agents ? "AGENTS.md" : "CLAUDE.md"}\n${content}`);
  }
  const project = join(cwd, ".nozy", "INSTRUCTIONS.md");
  if (existsSync(project)) {
    const content = readCapped(project);
    if (content) out.push(`# .nozy/INSTRUCTIONS.md\n${content}`);
  }
  return out;
}

export function shellNote(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") {
    return "Environment: Windows. The bash tool runs commands with cmd.exe. Use cmd syntax such as dir, type, findstr, where, and & to chain commands. Do not use ls, cat, grep, rm, or other bash-only syntax.";
  }
  return "Environment: Unix. The bash tool runs commands with /bin/bash -lc.";
}

export function buildSystemPrompt(cwd: string, extra: string[] = [], planMode = false, platform: NodeJS.Platform = process.platform): string {
  const parts = [SYSTEM_PROMPT, `Workspace: ${cwd}`, shellNote(platform)];
  if (planMode) parts.push(PLAN_MODE_NOTE);
  const context = loadContextFiles(cwd);
  if (context.length > 0) parts.push(context.join("\n\n"));
  if (extra.length > 0) parts.push(extra.join("\n\n"));
  return parts.join("\n\n");
}

export function appendUserMessage(messages: Message[], content: string): Message[] {
  return [...messages, { role: "user", content }];
}

void statSync;
