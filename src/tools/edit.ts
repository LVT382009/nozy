import { z } from "zod";
import { readFileSync, writeFileSync } from "node:fs";
import { resolveWorkspacePath, countLines, fileStat } from "./fs.ts";
import type { ToolContext } from "./context.ts";
import type { ToolResult } from "../types.ts";

export const editSchema = z.object({
  path: z.string().min(1),
  oldText: z.string().min(1, "oldText must not be empty"),
  newText: z.string(),
});

export async function executeEdit(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const parsed = editSchema.safeParse(args);
  if (!parsed.success) return { ok: false, output: `ERROR: ${parsed.error.issues[0]?.message ?? "invalid arguments"}` };
  const { path, oldText, newText } = parsed.data;
  const resolved = resolveWorkspacePath(ctx.workspace, path);
  const stat = fileStat(resolved.absolute);
  if (!stat) return { ok: false, output: `ERROR: File not found: ${resolved.relative}` };
  if (stat.isDirectory) return { ok: false, output: `ERROR: ${resolved.relative} is a directory.` };
  const original = readFileSync(resolved.absolute, "utf8");
  const occurrences = original.split(oldText).length - 1;
  if (occurrences === 0) return { ok: false, output: `ERROR: oldText not found in ${resolved.relative}. Read the file again and copy the exact text.` };
  if (occurrences > 1) {
    return { ok: false, output: `ERROR: oldText occurs ${occurrences} times in ${resolved.relative}. Include more surrounding text so it is unique.` };
  }
  // Use a function replacer so `$` in newText is not treated as a pattern.
  const updated = original.replace(oldText, () => newText);
  writeFileSync(resolved.absolute, updated, "utf8");
  const removed = countLines(oldText);
  const added = countLines(newText);
  const delta = added - removed;
  return { ok: true, output: `Edited ${resolved.relative} (${delta >= 0 ? "+" : ""}${delta} lines)` };
}
