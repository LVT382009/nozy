import { z } from "zod";
import { Glob } from "bun";
import { join } from "node:path";
import type { ToolContext } from "./context.ts";
import type { ToolResult } from "../types.ts";

export const globSchema = z.object({
  pattern: z.string().min(1),
});

const IGNORED_DIRS = new Set([".git", "node_modules", "dist", "build", ".next"]);
const MAX_RESULTS = 200;

export async function executeGlob(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const parsed = globSchema.safeParse(args);
  if (!parsed.success) return { ok: false, output: `ERROR: ${parsed.error.issues[0]?.message ?? "invalid arguments"}` };
  const { pattern } = parsed.data;
  let glob: Glob;
  try {
    glob = new Glob(pattern);
  } catch (error) {
    return { ok: false, output: `ERROR: invalid glob: ${(error as Error).message}` };
  }
  const found: Array<{ path: string; mtimeMs: number }> = [];
  try {
    for (const path of glob.scanSync({ cwd: ctx.workspace, onlyFiles: true, absolute: false })) {
      const normalized = path.split("\\").join("/");
      if (normalized.split("/").some((part) => IGNORED_DIRS.has(part))) continue;
      let mtimeMs = 0;
      try {
        const file = Bun.file(join(ctx.workspace, normalized));
        mtimeMs = file.lastModified ?? 0;
      } catch {
        mtimeMs = 0;
      }
      found.push({ path: normalized, mtimeMs });
    }
  } catch (error) {
    return { ok: false, output: `ERROR: glob failed: ${(error as Error).message}` };
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path));
  const selected = found.slice(0, MAX_RESULTS);
  if (selected.length === 0) return { ok: true, output: "No files found." };
  return { ok: true, output: selected.map((item) => item.path).join("\n") + (found.length > MAX_RESULTS ? `\n... (${found.length - MAX_RESULTS} more)` : "") };
}
