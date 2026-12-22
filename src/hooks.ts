import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ToolContext } from "./tools/context.ts";

export interface HookConfig {
  command: string;
  timeoutMs?: number;
}

export interface HookSet {
  [event: string]: HookConfig[];
}

export interface HookResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const hookEntrySchema = z.union([
  z.string().min(1).transform((command): HookConfig => ({ command })),
  z.object({ command: z.string().min(1), timeoutMs: z.number().int().positive().optional() }),
]);

const hookFileSchema = z.object({
  hooks: z.record(z.string(), z.array(hookEntrySchema)).default({}),
});

export function parseHookFile(raw: unknown): HookSet {
  const parsed = hookFileSchema.safeParse(raw);
  if (!parsed.success) return {};
  const set: HookSet = {};
  for (const [event, list] of Object.entries(parsed.data.hooks)) set[event] = [...list];
  return set;
}

/**
 * Load hooks. ~/.nozy/hooks.json (user) always loads. .nozy/hooks.json (project)
 * runs code from the repository, so it loads only after the project is trusted.
 */
export function loadHooks(cwd: string, nozyDir: string, trusted = true): HookSet {
  const result: HookSet = {};
  const merge = (file: string): void => {
    if (!existsSync(file)) return;
    try {
      const set = parseHookFile(JSON.parse(readFileSync(file, "utf8")) as unknown);
      for (const [event, list] of Object.entries(set)) result[event] = [...(result[event] ?? []), ...list];
    } catch {
      // A broken hook file must not stop Nozy.
    }
  };
  merge(join(nozyDir, "hooks.json"));
  if (trusted) merge(join(cwd, ".nozy", "hooks.json"));
  return result;
}

export async function runHook(hook: HookConfig, event: string, payload: unknown, ctx: ToolContext): Promise<HookResult> {
  const timeoutMs = hook.timeoutMs ?? 10_000;
  const proc = Bun.spawn(isWindows() ? ["cmd.exe", "/d", "/s", "/c", hook.command] : ["/bin/bash", "-lc", hook.command], {
    cwd: ctx.workspace,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "pipe",
    env: { ...process.env, NOZY_EVENT: event, NOZY_TOOL: String((payload as { tool?: string })?.tool ?? ""), NOZY_SESSION: ctx.sessionId },
  });
  try {
    if (proc.stdin && typeof proc.stdin !== "number") {
      proc.stdin.write(JSON.stringify(payload));
      proc.stdin.end();
    }
  } catch {
    // The hook may exit before it reads stdin.
  }
  // Read both pipes before waiting for exit, so short output is never lost.
  const stdoutPromise = new Response(proc.stdout as ReadableStream).text();
  const stderrPromise = new Response(proc.stderr as ReadableStream).text();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // Process already gone.
    }
  }, timeoutMs);
  const exitCode = await proc.exited;
  clearTimeout(timer);
  const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
  return { exitCode: timedOut ? 124 : exitCode, stdout, stderr };
}

/**
 * Run all hooks for an event.
 * - observe: a failure shows a warning and never stops the turn.
 * - block (before_tool): exit code 2 blocks the tool. Other failures only warn.
 */
export async function runHooks(
  hooks: HookSet,
  event: string,
  payload: unknown,
  ctx: ToolContext,
  mode: "block" | "observe",
): Promise<{ blocked: boolean; reason?: string; extra?: string }> {
  const list = hooks[event] ?? [];
  let extra = "";
  for (const hook of list) {
    let result: HookResult;
    try {
      result = await runHook(hook, event, payload, ctx);
    } catch (error) {
      ctx.emitNotice(`Hook ${event} failed to start: ${(error as Error).message}`);
      continue;
    }
    if (mode === "block") {
      if (result.exitCode === 2) {
        const reason = result.stderr.trim().split(/\r?\n/).pop() || "Blocked by hook.";
        return { blocked: true, reason };
      }
      if (result.exitCode !== 0) {
        ctx.emitNotice(`Hook before_tool failed (exit ${result.exitCode}): ${lastLine(result.stderr) || "no error text"}`);
        continue;
      }
    } else if (result.exitCode !== 0) {
      ctx.emitNotice(`Hook ${event} failed (exit ${result.exitCode}): ${lastLine(result.stderr) || "no error text"}`);
    }
    if (result.stdout.trim() !== "") extra += `${result.stdout.trim()}\n`;
  }
  const trimmed = extra.trim();
  return { blocked: false, extra: trimmed === "" ? undefined : trimmed.slice(0, 4000) };
}

function lastLine(text: string): string {
  return text.trim().split(/\r?\n/).pop() ?? "";
}

function isWindows(): boolean {
  return process.platform === "win32";
}

/** Project prompt files load only when the project is trusted. */
export function loadPromptFiles(cwd: string, trusted = true): Map<string, string> {
  const prompts = new Map<string, string>();
  if (!trusted) return prompts;
  const dir = join(cwd, ".nozy", "prompts");
  if (!existsSync(dir)) return prompts;
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(".md")) continue;
    try {
      prompts.set(entry.replace(/\.md$/, ""), readFileSync(join(dir, entry), "utf8"));
    } catch {
      // Skip unreadable prompt files.
    }
  }
  return prompts;
}

export function expandPrompt(template: string, args: string): string {
  const positional = args.trim().split(/\s+/).filter(Boolean);
  let result = template.replace(/\$ARGUMENTS|\$@/g, args.trim());
  for (let i = 0; i < 9; i++) {
    result = result.replace(new RegExp(`\\$${i + 1}`, "g"), positional[i] ?? "");
  }
  if (!template.includes("$ARGUMENTS") && !template.includes("$@") && !/\$\d/.test(template) && args.trim() !== "") {
    result = `${result.trimEnd()}\n\nUser input: ${args.trim()}`;
  }
  return result;
}

/** Expand `/name args` through a project prompt file. Other text returns undefined. */
export function expandPromptCommand(text: string, prompts: Map<string, string>): string | undefined {
  const match = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return undefined;
  const name = match[1]!;
  if (["help", "model", "clear", "compact", "prompts", "quit", "exit"].includes(name)) return undefined;
  const template = prompts.get(name);
  if (template === undefined) return undefined;
  return expandPrompt(template, match[2] ?? "");
}
