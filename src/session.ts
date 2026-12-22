import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Message, ReasoningBlock, ToolCall } from "./types.ts";
import { projectKey } from "./config.ts";
import { NozyError } from "./errors.ts";
import type { NozyPaths } from "./config.ts";

export interface SessionMeta {
  id: string;
  createdAt: string;
  updatedAt: string;
  cwd: string;
  projectKey: string;
  model: string;
  provider?: string;
  title?: string;
  version: string;
}

export interface SessionEvent {
  type: string;
  [key: string]: unknown;
}

export const APP_VERSION = "0.1.0";

export function sessionDir(paths: NozyPaths, cwd: string): string {
  return join(paths.sessionsDir, projectKey(cwd));
}

export function sessionFile(paths: NozyPaths, cwd: string, id: string): string {
  return join(sessionDir(paths, cwd), `${id}.jsonl`);
}

function timestampSlug(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function createSession(paths: NozyPaths, cwd: string, model: string, provider?: string): SessionMeta {
  const now = new Date();
  const shortId = randomUUID().replace(/-/g, "").slice(0, 8);
  const id = `${timestampSlug(now)}-${shortId}`;
  const dir = sessionDir(paths, cwd);
  mkdirSync(dir, { recursive: true });
  const meta: SessionMeta = {
    id,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    cwd,
    projectKey: projectKey(cwd),
    model,
    ...(provider ? { provider } : {}),
    version: APP_VERSION,
  };
  appendEvent(paths, cwd, id, { type: "session", ...meta });
  return meta;
}

/** Append one event as one JSON line and flush it to disk at once. */
export function appendEvent(paths: NozyPaths, cwd: string, id: string, event: SessionEvent): void {
  const file = sessionFile(paths, cwd, id);
  mkdirSync(join(file, ".."), { recursive: true });
  appendFileSync(file, `${JSON.stringify(event)}\n`, "utf8");
}

export function loadSession(paths: NozyPaths, cwd: string, idOrPrefix: string): { meta: SessionMeta; events: SessionEvent[] } {
  const dir = sessionDir(paths, cwd);
  if (!existsSync(dir)) throw new NozyError("SESSION_NOT_FOUND", "No sessions for this project.", 1, "Start a new session without --resume or --continue.");
  const files = readdirSync(dir).filter((name) => name.endsWith(".jsonl"));
  const match = files.find((name) => name === `${idOrPrefix}.jsonl` || name.startsWith(idOrPrefix) || name.includes(idOrPrefix));
  if (!match) {
    throw new NozyError("SESSION_NOT_FOUND", `Session not found: ${idOrPrefix}`, 1, "Run `nozy --resume` to list sessions for this folder.");
  }
  const id = match.replace(/\.jsonl$/, "");
  const content = readFileSync(join(dir, match), "utf8");
  const events: SessionEvent[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    try {
      events.push(JSON.parse(line) as SessionEvent);
    } catch {
      // Skip a damaged line but keep the rest of the session.
    }
  }
  const metaEvent = events.find((event) => event.type === "session");
  const meta: SessionMeta = metaEvent
    ? ({ ...(metaEvent as unknown as SessionMeta), id })
    : { id, createdAt: "", updatedAt: "", cwd, projectKey: projectKey(cwd), model: "", version: APP_VERSION };
  return { meta, events };
}

export function listSessions(paths: NozyPaths, cwd: string): SessionMeta[] {
  const dir = sessionDir(paths, cwd);
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((name) => name.endsWith(".jsonl"));
  const metas: SessionMeta[] = [];
  for (const file of files) {
    try {
      const content = readFileSync(join(dir, file), "utf8");
      const first = content.split(/\r?\n/).find((line) => line.trim() !== "");
      if (!first) continue;
      const event = JSON.parse(first) as SessionEvent;
      if (event.type === "session") metas.push(event as unknown as SessionMeta);
    } catch {
      // Skip unreadable session files.
    }
  }
  metas.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
  return metas;
}

/** Rebuild the message list for the model from session events. */
export function rebuildMessages(events: SessionEvent[]): Message[] {
  let messages: Message[] = [];
  for (const event of events) {
    if (event.type === "user") {
      messages.push({ role: "user", content: String(event.content ?? "") });
    } else if (event.type === "assistant") {
      const toolCalls = Array.isArray(event.toolCalls) ? (event.toolCalls as ToolCall[]) : undefined;
      const reasoning = Array.isArray(event.reasoning) ? (event.reasoning as ReasoningBlock[]) : undefined;
      messages.push({
        role: "assistant",
        content: String(event.content ?? ""),
        ...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
        ...(reasoning && reasoning.length > 0 ? { reasoning } : {}),
      });
    } else if (event.type === "tool_result") {
      messages.push({
        role: "tool",
        toolCallId: String(event.toolCallId ?? ""),
        toolName: String(event.toolName ?? ""),
        content: String(event.content ?? ""),
        isError: Boolean(event.isError),
      });
    } else if (event.type === "compaction") {
      messages = [{ role: "user", content: `Conversation summary (compacted):\n${String(event.summary ?? "")}` }];
    }
  }
  return messages;
}

export function sessionTitle(events: SessionEvent[]): string {
  const user = events.find((event) => event.type === "user");
  const text = user ? String(user.content ?? "") : "";
  return text.replace(/\s+/g, " ").trim().slice(0, 60) || "untitled";
}

export function sessionMtime(paths: NozyPaths, cwd: string, id: string): number {
  try {
    return statSync(sessionFile(paths, cwd, id)).mtimeMs;
  } catch {
    return 0;
  }
}

export { randomUUID };
