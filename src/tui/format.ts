import { parseToolArgs } from "../types.ts";

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/** Short, single-line summary of tool arguments for cards, logs, and the approval card. */
export function toolArgsSummary(name: string, argsText: string): string {
  const parsed = parseToolArgs(argsText);
  const args: Record<string, unknown> = parsed.ok ? parsed.args : {};
  let text: string;
  if (name === "bash") text = String(args.command ?? argsText);
  else if (name === "read") text = `${String(args.path ?? "")}${args.offset ? `  lines ${String(args.offset)}+` : ""}`;
  else if (name === "write" || name === "edit") text = String(args.path ?? "");
  else if (name === "grep") text = `${String(args.pattern ?? "")}${args.path ? `  in ${String(args.path)}` : ""}${args.include ? `  (${String(args.include)})` : ""}`;
  else if (name === "glob") text = String(args.pattern ?? "");
  else text = argsText;
  return text.replace(/\s+/g, " ").trim();
}
