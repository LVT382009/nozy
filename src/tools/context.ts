import type { Policy, NozyPaths } from "../config.ts";
import type { HookSet } from "../hooks.ts";

export interface ToolContext {
  workspace: string;
  sessionId: string;
  policy: Policy;
  paths: NozyPaths;
  autoApprove: boolean;
  planMode: boolean;
  sessionAllows: Set<string>;
  hooks: HookSet;
  signal?: AbortSignal;
  readCache: Map<string, { size: number; mtimeMs: number; lines: number; rangeKey: string }>;
  approve: (toolName: string, args: Record<string, unknown>) => Promise<"allow" | "deny" | "session">;
  emitNotice: (message: string) => void;
}

export interface ToolDefinition {
  name: string;
  description: string;
  risk: "safe" | "risky";
  schema: import("zod").ZodObject<any>;
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<import("../types.ts").ToolResult>;
}

export type ToolRegistry = Record<string, ToolDefinition>;
