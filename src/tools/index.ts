import { z } from "zod";
import { isSimpleShellCommand, matchPattern } from "../config.ts";
import { NozyError } from "../errors.ts";
import { runHooks } from "../hooks.ts";
import type { ToolContext, ToolDefinition, ToolRegistry } from "./context.ts";
import type { ToolResult, ToolSpec } from "../types.ts";
import { readSchema, executeRead } from "./read.ts";
import { writeSchema, executeWrite } from "./write.ts";
import { editSchema, executeEdit } from "./edit.ts";
import { bashSchema, executeBash } from "./bash.ts";
import { grepSchema, executeGrep } from "./grep.ts";
import { globSchema, executeGlob } from "./glob.ts";

export type { ToolContext, ToolDefinition, ToolRegistry } from "./context.ts";

export const TOOL_NAMES = ["read", "write", "edit", "bash", "grep", "glob"] as const;

export const TOOL_DESCRIPTIONS: Record<string, string> = {
  read:
    "Read a file from the workspace. Returns line-numbered text. Supports offset and limit. Output is capped at 2000 lines or 50 KB. A repeated read of an unchanged file returns a short unchanged note.",
  write: "Create or overwrite a file in the workspace. Creates parent directories as needed.",
  edit: "Replace one exact text block in a file. oldText must occur exactly once. Fails when oldText is missing or not unique.",
  bash:
    "Run a shell command in the workspace root. Returns stdout, stderr, exit code, and run time. Default timeout 60s. Output is capped; large output is saved to a log file.",
  grep: "Search file contents with a regular expression. Returns file, line, column, and text. Skips .git, node_modules, dist, and binary files. Capped at 200 matches.",
  glob: "Find files by glob pattern. Returns paths newest first. Skips .git and node_modules. Capped at 200 files.",
};

const TOOL_SCHEMAS: Record<string, z.ZodObject<any>> = {
  read: readSchema,
  write: writeSchema,
  edit: editSchema,
  bash: bashSchema,
  grep: grepSchema,
  glob: globSchema,
};

const TOOL_RISK: Record<string, "safe" | "risky"> = {
  read: "safe",
  grep: "safe",
  glob: "safe",
  write: "risky",
  edit: "risky",
  bash: "risky",
};

const TOOL_EXECUTORS: Record<string, (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>> = {
  read: executeRead,
  write: executeWrite,
  edit: executeEdit,
  bash: executeBash,
  grep: executeGrep,
  glob: executeGlob,
};

export function createToolRegistry(): ToolRegistry {
  const registry: ToolRegistry = {};
  for (const name of TOOL_NAMES) {
    registry[name] = {
      name,
      description: TOOL_DESCRIPTIONS[name]!,
      risk: TOOL_RISK[name]!,
      schema: TOOL_SCHEMAS[name]!,
      execute: TOOL_EXECUTORS[name]!,
    };
  }
  return registry;
}

export function toolSpecs(registry: ToolRegistry, only?: Set<string>): ToolSpec[] {
  return Object.values(registry)
    .filter((tool) => !only || only.has(tool.name))
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: z.toJSONSchema(tool.schema) as Record<string, unknown>,
    }));
}

/** Decide allow / ask / deny for one tool call. Deny always wins. */
export function decideTool(tool: ToolDefinition, args: Record<string, unknown>, ctx: ToolContext): "allow" | "deny" | "ask" {
  const policyValue = ctx.policy.tools[tool.name] ?? "ask";
  if (policyValue === "deny") return "deny";
  if (ctx.planMode && tool.risk === "risky") return "deny";
  if (tool.name === "bash") {
    const command = String(args.command ?? "");
    const lower = command.trim().toLowerCase();
    for (const pattern of ctx.policy.bash.deny) {
      if (matchPattern(pattern.toLowerCase(), lower)) return "deny";
    }
    // An allow pattern counts only for one plain command. `git status && evil` is not allowed.
    if (isSimpleShellCommand(command) && ctx.policy.bash.allow.some((pattern) => matchPattern(pattern, command.trim()))) return "allow";
  }
  if (ctx.sessionAllows.has(tool.name)) return "allow";
  if (policyValue === "allow") return "allow";
  if (ctx.autoApprove) return "allow";
  return "ask";
}

export async function runTool(registry: ToolRegistry, name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const tool = registry[name];
  if (!tool) return { ok: false, output: `ERROR: Unknown tool "${name}". Available tools: ${Object.keys(registry).join(", ")}.` };
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, output: `ERROR: Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "args"}: ${i.message}`).join("; ")}` };
  }
  const data = parsed.data as Record<string, unknown>;

  const decision = decideTool(tool, data, ctx);
  if (decision === "deny") {
    const reason = ctx.planMode && tool.risk === "risky" ? `Plan mode is read-only, so ${name} is blocked.` : `Policy denied ${name}.`;
    return { ok: false, blocked: true, output: `ERROR: ${reason}` };
  }
  if (decision === "ask") {
    const answer = await ctx.approve(tool.name, data);
    if (answer === "deny") return { ok: false, blocked: true, output: `ERROR: The user denied ${name}.` };
    if (answer === "session") ctx.sessionAllows.add(tool.name);
  }

  const payload = { tool: name, args: data, sessionId: ctx.sessionId, cwd: ctx.workspace };
  const before = await runHooks(ctx.hooks, "before_tool", payload, ctx, "block");
  if (before.blocked) return { ok: false, blocked: true, output: `ERROR: Blocked by before_tool hook: ${before.reason ?? "Blocked by hook."}` };

  let result: ToolResult;
  try {
    result = await tool.execute(data, ctx);
  } catch (error) {
    const message = error instanceof NozyError ? error.message : (error as Error).message;
    result = { ok: false, output: `ERROR: ${message}` };
  }

  const after = await runHooks(ctx.hooks, "after_tool", { ...payload, ok: result.ok, output: result.output.slice(0, 2000) }, ctx, "observe");
  if (after.extra) {
    result = { ...result, output: `${result.output}\n\n[after_tool hook]\n${after.extra}` };
  }
  return result;
}
