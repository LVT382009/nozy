import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { workspaceRoot } from "../config.ts";
import { NozyError } from "../errors.ts";

export interface ResolvedPath {
  absolute: string;
  relative: string;
}

/** Resolve a path inside the workspace. Rejects `..`, symlink escapes, and control characters. */
export function resolveWorkspacePath(workspace: string, inputPath: string): ResolvedPath {
  const root = workspaceRoot(workspace);
  if (inputPath.trim() === "") throw new NozyError("BAD_PATH", "Path is empty.", 2, "Use a path inside the workspace.");
  if (/[\u0000-\u001f\u007f]/.test(inputPath)) {
    throw new NozyError("BAD_PATH", "Path contains control characters.", 2, "Use a normal file path inside the workspace.");
  }
  const absolute = resolve(root, inputPath);
  let real = absolute;
  try {
    real = realpathSync(absolute);
  } catch {
    // New file: resolve the nearest existing parent, so a symlinked parent cannot escape.
    let parent = resolve(absolute, "..");
    while (parent !== root && !existsSync(parent)) {
      const next = resolve(parent, "..");
      if (next === parent) break;
      parent = next;
    }
    if (existsSync(parent)) {
      real = join(realpathSync(parent), relative(parent, absolute));
    }
  }
  const rel = relative(root, real);
  if (rel === "" || rel === ".") return { absolute: real, relative: "." };
  if (rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith("../") || resolve(real) === resolve(root, "..")) {
    throw new NozyError("PATH_OUTSIDE", `Path is outside the workspace: ${inputPath}`, 2, "Stay inside the project folder.");
  }
  if (real !== root && !real.startsWith(root + sep)) {
    throw new NozyError("PATH_OUTSIDE", `Path is outside the workspace: ${inputPath}`, 2, "Stay inside the project folder.");
  }
  return { absolute: real, relative: rel.split(sep).join("/") };
}

export function isBinaryBuffer(buffer: Uint8Array): boolean {
  const limit = Math.min(buffer.length, 8000);
  for (let i = 0; i < limit; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export function countLines(text: string): number {
  if (text === "") return 0;
  return text.endsWith("\n") ? text.slice(0, -1).split("\n").length : text.split("\n").length;
}

export function ensureParentDir(file: string): void {
  mkdirSync(resolve(file, ".."), { recursive: true });
}

export function fileStat(file: string): { size: number; mtimeMs: number; isDirectory: boolean } | undefined {
  try {
    const stat = statSync(file);
    return { size: stat.size, mtimeMs: stat.mtimeMs, isDirectory: stat.isDirectory() };
  } catch {
    return undefined;
  }
}

export function readTextFile(file: string): string {
  return readFileSync(file, "utf8");
}

export function basenameOf(file: string): string {
  return basename(file);
}
