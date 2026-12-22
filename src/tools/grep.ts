import { z } from "zod";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { resolveWorkspacePath, isBinaryBuffer } from "./fs.ts";
import type { ToolContext } from "./context.ts";
import type { ToolResult } from "../types.ts";

export const grepSchema = z.object({
  pattern: z.string().min(1),
  path: z.string().optional(),
  include: z.string().optional(),
});

const IGNORED_DIRS = new Set([".git", "node_modules", "dist", "build", ".next"]);
const MAX_RESULTS = 200;
const MAX_FILE_BYTES = 2_000_000;

interface Match {
  file: string;
  line: number;
  column: number;
  text: string;
}

function collectFiles(root: string, current: string, include: string | undefined, results: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(current);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(current, entry);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      collectFiles(root, full, include, results);
    } else if (stat.isFile()) {
      if (include && !matchesInclude(include, relative(root, full).split("\\").join("/"))) continue;
      if (stat.size > MAX_FILE_BYTES) continue;
      results.push(full);
    }
  }
}

/** `*.ts` matches any path ending in .ts; `src/*.ts` matches the relative path. */
function matchesInclude(pattern: string, relativePath: string): boolean {
  let regex = "";
  for (const ch of pattern) {
    if (ch === "*") regex += "[^/]*";
    else if (ch === "?") regex += "[^/]";
    else regex += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  const anchored = pattern.includes("/") ? `^${regex}$` : `(^|/)${regex}$`;
  return new RegExp(anchored).test(relativePath);
}

export async function executeGrep(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const parsed = grepSchema.safeParse(args);
  if (!parsed.success) return { ok: false, output: `ERROR: ${parsed.error.issues[0]?.message ?? "invalid arguments"}` };
  const { pattern, path, include } = parsed.data;
  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch (error) {
    return { ok: false, output: `ERROR: invalid regex: ${(error as Error).message}` };
  }

  const root = path ? resolveWorkspacePath(ctx.workspace, path).absolute : ctx.workspace;
  let rootStat;
  try {
    rootStat = statSync(root);
  } catch {
    return { ok: false, output: `ERROR: Path not found: ${path}` };
  }
  if (rootStat.isFile()) {
    return { ok: true, output: searchFile(root, ctx.workspace, regex) };
  }

  const files: string[] = [];
  collectFiles(root, root, include, files);

  const matches: Match[] = [];
  let limitHit = false;
  for (const file of files) {
    let buffer: Buffer;
    try {
      buffer = readFileSync(file);
    } catch {
      continue;
    }
    if (isBinaryBuffer(new Uint8Array(buffer))) continue;
    const lines = buffer.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      if (line.length > 2000) continue;
      const match = regex.exec(line);
      if (!match) continue;
      matches.push({ file: relative(ctx.workspace, file).split("\\").join("/"), line: i + 1, column: match.index + 1, text: line.trim().slice(0, 300) });
      if (matches.length >= MAX_RESULTS) {
        limitHit = true;
        break;
      }
    }
    if (limitHit) break;
  }

  if (matches.length === 0) return { ok: true, output: "No matches found." };
  const body = matches.map((m) => `${m.file}:${m.line}:${m.column}: ${m.text}`).join("\n");
  const suffix = limitHit ? `\n... (stopped at ${MAX_RESULTS} matches; narrow the pattern or path)` : "";
  return { ok: true, output: body + suffix };
}

function searchFile(file: string, workspace: string, regex: RegExp): string {
  const rel = relative(workspace, file).split("\\").join("/");
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < MAX_RESULTS; i++) {
    const line = lines[i] ?? "";
    const match = regex.exec(line);
    if (match) out.push(`${rel}:${i + 1}:${match.index + 1}: ${line.trim().slice(0, 300)}`);
  }
  return out.length === 0 ? "No matches found." : out.join("\n");
}
