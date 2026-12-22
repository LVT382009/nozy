import { z } from "zod";
import { readFileSync } from "node:fs";
import { resolveWorkspacePath, isBinaryBuffer, fileStat } from "./fs.ts";
import type { ToolContext } from "./context.ts";
import type { ToolResult } from "../types.ts";

export const readSchema = z.object({
  path: z.string().min(1),
  offset: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).optional(),
});

const MAX_LINES = 2000;
const MAX_BYTES = 50_000;

function cacheKey(path: string, offset: number, limit: number): string {
  return `${path}:${offset}:${limit}`;
}

export async function executeRead(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const parsed = readSchema.safeParse(args);
  if (!parsed.success) return { ok: false, output: `ERROR: ${parsed.error.issues[0]?.message ?? "invalid arguments"}` };
  const { path, offset = 1, limit = MAX_LINES } = parsed.data;
  const resolved = resolveWorkspacePath(ctx.workspace, path);
  const stat = fileStat(resolved.absolute);
  if (!stat) return { ok: false, output: `ERROR: File not found: ${resolved.relative}` };
  if (stat.isDirectory) return { ok: false, output: `ERROR: ${resolved.relative} is a directory. Use glob to list files.` };

  const clampedLimit = Math.min(limit, MAX_LINES);
  const key = cacheKey(resolved.relative, offset, clampedLimit);
  const cached = ctx.readCache.get(resolved.relative);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs && cached.rangeKey === key) {
    return { ok: true, output: `File unchanged since last read: ${resolved.relative} (${cached.lines} lines).` };
  }

  const buffer = new Uint8Array(readFileSync(resolved.absolute));
  if (isBinaryBuffer(buffer)) return { ok: false, output: `ERROR: Binary file; cannot display ${resolved.relative}` };
  const text = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
  const allLines = text === "" ? [] : text.split(/\r?\n/);
  if (allLines.length > 0 && allLines[allLines.length - 1] === "") allLines.pop();

  const start = offset - 1;
  const end = Math.min(allLines.length, start + clampedLimit);
  const selected = allLines.slice(start, end);
  if (start >= allLines.length) {
    return { ok: true, output: `Offset ${offset} is past the end of ${resolved.relative} (${allLines.length} lines).` };
  }
  let body = selected.map((line, index) => `${String(start + index + 1).padStart(4, " ")} ${line}`).join("\n");
  if (body.length > MAX_BYTES) body = `${body.slice(0, MAX_BYTES)}\n... (truncated at ${MAX_BYTES} characters; use offset and limit for more)`;

  ctx.readCache.set(resolved.relative, { size: stat.size, mtimeMs: stat.mtimeMs, lines: allLines.length, rangeKey: key });
  const suffix = end < allLines.length ? `\n... (${allLines.length - end} more lines; use offset ${end + 1})` : "";
  return { ok: true, output: `${body}${suffix}` };
}
