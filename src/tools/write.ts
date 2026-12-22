import { z } from "zod";
import { writeFileSync } from "node:fs";
import { resolveWorkspacePath, ensureParentDir, countLines } from "./fs.ts";
import type { ToolContext } from "./context.ts";
import type { ToolResult } from "../types.ts";

export const writeSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
});

export async function executeWrite(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const parsed = writeSchema.safeParse(args);
  if (!parsed.success) return { ok: false, output: `ERROR: ${parsed.error.issues[0]?.message ?? "invalid arguments"}` };
  const { path, content } = parsed.data;
  const resolved = resolveWorkspacePath(ctx.workspace, path);
  ensureParentDir(resolved.absolute);
  writeFileSync(resolved.absolute, content, "utf8");
  return { ok: true, output: `Wrote ${resolved.relative} (${Buffer.byteLength(content, "utf8")} bytes, ${countLines(content)} lines)` };
}
