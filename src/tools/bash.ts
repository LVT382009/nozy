import { z } from "zod";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "./context.ts";
import type { ToolResult } from "../types.ts";

export const bashSchema = z.object({
  command: z.string().min(1),
  timeoutMs: z.number().int().min(100).max(600_000).optional(),
});

const DEFAULT_TIMEOUT = 60_000;
const MAX_OUTPUT = 30_000;

function isWindows(): boolean {
  return process.platform === "win32";
}

function shellCommand(command: string): string[] {
  if (isWindows()) return ["cmd.exe", "/d", "/s", "/c", command];
  return ["/bin/bash", "-lc", command];
}

export async function executeBash(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const parsed = bashSchema.safeParse(args);
  if (!parsed.success) return { ok: false, output: `ERROR: ${parsed.error.issues[0]?.message ?? "invalid arguments"}` };
  const { command, timeoutMs = DEFAULT_TIMEOUT } = parsed.data;
  if (ctx.signal?.aborted) return { ok: false, output: "ERROR: Command cancelled before start." };

  const started = Date.now();
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(shellCommand(command), {
      cwd: ctx.workspace,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
      env: { ...process.env },
      ...(isWindows() ? {} : { detached: true }),
    });
  } catch (error) {
    return { ok: false, output: `ERROR: Could not start shell: ${(error as Error).message}` };
  }

  const stdoutPromise = new Response(proc.stdout as ReadableStream).text();
  const stderrPromise = new Response(proc.stderr as ReadableStream).text();

  let timedOut = false;
  let cancelled = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killProcessTree(proc.pid);
  }, timeoutMs);
  const onAbort = (): void => {
    cancelled = true;
    killProcessTree(proc.pid);
  };
  ctx.signal?.addEventListener("abort", onAbort, { once: true });

  const exitCode = await proc.exited;
  clearTimeout(timer);
  ctx.signal?.removeEventListener("abort", onAbort);
  const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
  const durationMs = Date.now() - started;

  // Cut output to protect the model context and save the full log on disk.
  let combined = [stdout, stderr].filter((part) => part !== "").join("\n");
  let logNote = "";
  if (combined.length > MAX_OUTPUT) {
    try {
      const dir = join(ctx.paths.toolOutputDir, ctx.sessionId);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${Date.now()}.log`);
      writeFileSync(file, combined, "utf8");
      logNote = `\n... (output cut at ${MAX_OUTPUT} characters; full output saved to ${file})`;
    } catch {
      logNote = `\n... (output cut at ${MAX_OUTPUT} characters)`;
    }
    combined = combined.slice(0, MAX_OUTPUT) + logNote;
  }

  const status = timedOut
    ? `Timed out after ${timeoutMs}ms. Process tree stopped.`
    : cancelled
      ? "Cancelled by the user. Process tree stopped."
      : `Exit code ${exitCode}. Run time ${durationMs}ms.`;
  const output = `${status}\n${combined}`.trimEnd();
  if (timedOut || cancelled || exitCode !== 0) return { ok: false, output };
  return { ok: true, output };
}

function killProcessTree(pid: number): void {
  if (isWindows()) {
    try {
      Bun.spawnSync(["taskkill", "/pid", String(pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore", timeout: 5000 });
    } catch {
      // Ignore kill errors.
    }
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Process already gone.
    }
  }
}
