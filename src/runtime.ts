import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { loadHooks, loadPromptFiles, expandPromptCommand, type HookSet } from "./hooks.ts";
import {
  loadPolicy,
  resolveModel,
  nozyPaths,
  saveSavedConfig,
  workspaceRoot,
  isTrusted,
  type NozyPaths,
  type Policy,
  type ResolvedModel,
  type SavedConfig,
  type ToolPolicy,
} from "./config.ts";
import { buildSystemPrompt } from "./prompt.ts";
import { appendEvent, createSession, loadSession, rebuildMessages, type SessionEvent, type SessionMeta } from "./session.ts";
import { compactMessages } from "./compact.ts";
import { createProvider, type Provider } from "./providers/index.ts";
import { createToolRegistry, TOOL_NAMES, type ToolContext, type ToolRegistry } from "./tools/index.ts";
import { runLoop, DEFAULT_MAX_STEPS, type LoopResult } from "./loop.ts";
import { NozyError } from "./errors.ts";
import type { AgentEvent, Message } from "./types.ts";

export type ApproveHandler = (toolName: string, args: Record<string, unknown>) => Promise<"allow" | "allow-once" | "deny" | "session">;

export interface RuntimeOptions {
  cwd: string;
  env?: Record<string, string | undefined>;
  paths?: NozyPaths;
  modelSpec?: string;
  providerName?: string;
  resumeId?: string;
  autoApprove?: boolean;
  planMode?: boolean;
  tools?: Set<string> | null;
  maxSteps?: number;
  extraSystem?: string[];
  trusted?: boolean;
}

export interface RuntimeInfo {
  provider: string;
  model: string;
  contextWindow: number;
}

/** Shared state for one Nozy run. Used by both the TUI and headless mode. */
export class AgentRuntime {
  readonly cwd: string;
  readonly env: Record<string, string | undefined>;
  readonly paths: NozyPaths;
  readonly registry: ToolRegistry = createToolRegistry();
  readonly policy: Policy;
  readonly hooks: HookSet;
  readonly prompts: Map<string, string>;
  readonly ctx: ToolContext;
  readonly maxSteps: number;
  readonly toolsFilter: Set<string> | null;
  readonly extraSystem: string[];
  readonly trusted: boolean;

  resolved: ResolvedModel;
  provider: Provider;
  session: SessionMeta;
  messages: Message[];
  planMode: boolean;
  approveHandler: ApproveHandler | undefined;
  emitSink: ((event: AgentEvent) => void) | undefined;

  constructor(options: RuntimeOptions) {
    this.cwd = workspaceRoot(options.cwd);
    this.env = options.env ?? process.env;
    this.paths = options.paths ?? nozyPaths(this.env);
    this.maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
    this.extraSystem = options.extraSystem ?? [];
    this.planMode = options.planMode ?? false;
    this.trusted = options.trusted ?? isTrusted(this.cwd, this.paths);
    this.policy = loadPolicy(this.cwd, this.trusted);
    this.hooks = loadHooks(this.cwd, this.paths.nozyDir, this.trusted);
    this.prompts = loadPromptFiles(this.cwd, this.trusted);
    this.toolsFilter = options.tools === undefined ? null : options.tools;

    this.resolved = resolveModel({
      cwd: this.cwd,
      env: this.env,
      paths: this.paths,
      ...(options.modelSpec ? { modelSpec: options.modelSpec } : {}),
      ...(options.providerName ? { providerName: options.providerName } : {}),
    });
    this.provider = createProvider(this.resolved.provider, this.resolved.apiKey);

    if (options.resumeId) {
      const loaded = loadSession(this.paths, this.cwd, options.resumeId);
      this.session = loaded.meta;
      this.messages = rebuildMessages(loaded.events);
    } else {
      this.session = createSession(this.paths, this.cwd, this.resolved.model.id, this.resolved.providerName);
      this.messages = [];
    }

    this.ctx = {
      workspace: this.cwd,
      sessionId: this.session.id,
      policy: this.policy,
      paths: this.paths,
      autoApprove: options.autoApprove ?? false,
      planMode: this.planMode,
      sessionAllows: new Set<string>(),
      hooks: this.hooks,
      readCache: new Map(),
      approve: async (toolName, args) => {
        if (!this.approveHandler) return "deny";
        const answer = await this.approveHandler(toolName, args);
        return answer === "allow-once" ? "allow" : answer;
      },
      emitNotice: (message) => {
        this.emitSink?.({ type: "notice", message });
      },
    };

    this.record({ type: "session_start", id: this.session.id });
  }

  info(): RuntimeInfo {
    return { provider: this.resolved.providerName, model: this.resolved.model.id, contextWindow: this.resolved.model.contextWindow };
  }

  setPlanMode(on: boolean): void {
    this.planMode = on;
    this.ctx.planMode = on;
    this.record({ type: "mode", mode: on ? "plan" : "build" });
  }

  /** Switch the active model. Throws NozyError when the spec is unknown. */
  setModel(spec: string): RuntimeInfo {
    const next = resolveModel({ cwd: this.cwd, env: this.env, paths: this.paths, modelSpec: spec });
    this.resolved = next;
    this.provider = createProvider(next.provider, next.apiKey);
    this.session = { ...this.session, model: next.model.id, provider: next.providerName };
    this.record({ type: "model", model: next.model.id, provider: next.providerName });
    return this.info();
  }

  setToolPolicy(name: string, value: ToolPolicy): void {
    this.policy.tools[name] = value;
  }

  newSession(): void {
    this.session = createSession(this.paths, this.cwd, this.resolved.model.id, this.resolved.providerName);
    this.ctx.sessionId = this.session.id;
    this.messages = [];
    this.ctx.sessionAllows.clear();
    this.ctx.readCache.clear();
    this.record({ type: "session_start", id: this.session.id });
  }

  resumeSession(idOrPrefix: string): void {
    const loaded = loadSession(this.paths, this.cwd, idOrPrefix);
    this.session = loaded.meta;
    this.ctx.sessionId = loaded.meta.id;
    this.messages = rebuildMessages(loaded.events);
    for (const event of loaded.events) {
      if (event.type === "mode" && event.mode === "plan") this.setPlanMode(true);
    }
  }

  /** Tools offered to the model this turn. Plan mode keeps only safe tools. */
  turnToolFilter(): Set<string> | undefined {
    let names: string[] = [...TOOL_NAMES];
    if (this.toolsFilter) names = names.filter((n) => this.toolsFilter!.has(n));
    if (this.planMode) names = names.filter((n) => n === "read" || n === "grep" || n === "glob");
    if (names.length === TOOL_NAMES.length) return this.toolsFilter ?? undefined;
    return new Set(names);
  }

  buildSystem(): string {
    return buildSystemPrompt(this.cwd, this.extraSystem, this.planMode);
  }

  record(event: SessionEvent): void {
    try {
      appendEvent(this.paths, this.cwd, this.session.id, event);
    } catch {
      // A session write failure must not stop the turn.
    }
  }

  /** Run one user prompt through the loop. */
  async turn(prompt: string, emit: (event: AgentEvent) => void, signal?: AbortSignal): Promise<LoopResult> {
    const text = expandPromptCommand(prompt, this.prompts) ?? prompt;
    this.record({ type: "user", content: text });
    this.messages = [...this.messages, { role: "user", content: text }];
    if (!this.session.title) this.session = { ...this.session, title: text.replace(/\s+/g, " ").trim().slice(0, 60) };

    this.emitSink = emit;
    this.ctx.signal = signal;
    const filter = this.turnToolFilter();
    let result: LoopResult;
    try {
      result = await runLoop({
        provider: this.provider,
        model: this.resolved.model.id,
        system: this.buildSystem(),
        messages: this.messages,
        registry: this.registry,
        ...(filter ? { toolFilter: filter } : {}),
        ctx: this.ctx,
        maxSteps: this.maxSteps,
        contextWindow: this.resolved.model.contextWindow,
        ...(signal ? { signal } : {}),
        emit,
        record: (event) => this.record(event as SessionEvent),
      });
    } finally {
      this.ctx.signal = undefined;
    }
    this.messages = result.messages;
    this.record({ type: "turn_end", stopReason: result.stopReason, usage: result.usage, text: result.text });
    return result;
  }

  /** Compact the context now with an optional focus text. */
  async compactNow(focus: string | undefined, signal?: AbortSignal): Promise<{ summary: string; beforeTokens: number; afterTokens: number }> {
    const result = await compactMessages(this.provider, this.resolved.model.id, this.messages, focus, signal);
    this.messages = result.messages;
    this.ctx.readCache.clear();
    this.record({ type: "compaction", summary: result.summary, beforeTokens: result.beforeTokens, afterTokens: result.afterTokens });
    this.emitSink?.({ type: "compaction", beforeTokens: result.beforeTokens, afterTokens: result.afterTokens });
    return { summary: result.summary, beforeTokens: result.beforeTokens, afterTokens: result.afterTokens };
  }

  /** Save a provider key and remember the provider and model. */
  saveKey(providerName: string, apiKey: string, model?: string): void {
    const config: SavedConfig = { provider: providerName, keys: { [providerName]: apiKey }, ...(model ? { model } : {}) };
    saveSavedConfig(config, this.paths);
  }
}

export function resolveCwd(input: string | undefined): string {
  const dir = resolve(input ?? process.cwd());
  if (!existsSync(dir)) throw new NozyError("BAD_CWD", `Folder does not exist: ${dir}`, 2, "Check the path given to --cwd.");
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}
