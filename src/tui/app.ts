import { Screen } from "./screen.ts";
import { detectColorMode, theme } from "./theme.ts";
import { Terminal, type Key } from "./terminal.ts";
import { drawFrame } from "./views.ts";
import { createInitialState, type AppState, type Block, type ProviderChoice, type ToolBlock } from "./state.ts";
import {
  COMPATIBLE_PROVIDER,
  hasProjectConfig,
  isLocalUrl,
  isTrusted,
  loadModels,
  loadSavedConfig,
  saveCompatibleModel,
  saveSavedConfig,
  trustProject,
  type NozyPaths,
  type ProviderConfig,
} from "../config.ts";
import { AgentRuntime } from "../runtime.ts";
import { createProvider } from "../providers/index.ts";
import { listSessions, type SessionMeta } from "../session.ts";
import { expandPromptCommand } from "../hooks.ts";
import { estimateTokens } from "../types.ts";
import { NozyError } from "../errors.ts";

export interface TuiOptions {
  cwd: string;
  paths: NozyPaths;
  modelSpec?: string;
  providerName?: string;
  continueSession: boolean;
  resumePicker: boolean;
  resumeId?: string;
  planMode?: boolean;
  tools?: Set<string> | null;
  maxSteps?: number;
}

export async function runTui(options: TuiOptions): Promise<number> {
  const app = new App(options);
  return app.run();
}

class App {
  private readonly options: TuiOptions;
  private readonly terminal = new Terminal();
  private state: AppState;
  private runtime: AgentRuntime | null = null;
  private screen: Screen | null = null;
  private busy = false;
  private abort: AbortController | undefined;
  private approvalResolve: ((answer: "allow" | "allow-once" | "deny" | "session") => void) | undefined;
  private spinnerTimer: ReturnType<typeof setInterval> | undefined;
  private resolveExit: ((code: number) => void) | undefined;
  private exited = false;
  private lastCtrlC = 0;
  private pendingResumePicker = false;
  private pendingResumeId: string | undefined;
  private pendingStart = false;

  constructor(options: TuiOptions) {
    this.options = options;
    this.state = createInitialState({ cwd: options.cwd, mode: options.planMode ? "plan" : "build" });
  }

  async run(): Promise<number> {
    this.terminal.enter();
    this.terminal.onKey((key) => {
      try {
        this.onKey(key);
      } catch (error) {
        this.pushError(error);
        this.render();
      }
    });
    this.terminal.onResize(() => {
      this.screen = null;
      this.render();
    });
    this.spinnerTimer = setInterval(() => {
      if (this.busy) {
        this.state.spinnerFrame += 1;
        this.render();
      }
    }, 90);
    return new Promise<number>((resolve) => {
      this.resolveExit = resolve;
      void this.init();
    });
  }

  // ---------- startup ----------

  private async init(): Promise<void> {
    this.pendingResumePicker = this.options.resumePicker;
    this.pendingResumeId = this.options.resumeId;
    const trusted = isTrusted(this.options.cwd, this.options.paths);

    if (!trusted && hasProjectConfig(this.options.cwd)) {
      this.state.overlay = { kind: "trust" };
      this.render();
      return;
    }
    this.afterTrust(false);
  }

  private afterTrust(trusted: boolean): void {
    try {
      if (trusted) trustProject(this.options.cwd, this.options.paths);
      this.startRuntime();
    } catch (error) {
      if (error instanceof NozyError && ["MISSING_KEY", "NO_PROVIDER", "UNKNOWN_PROVIDER", "NO_MODEL"].includes(error.code)) {
        this.openProviderPicker();
        return;
      }
      this.exitWithError(error);
    }
  }

  private startRuntime(): void {
    let resumeId = this.pendingResumeId;
    if (this.options.continueSession) {
      const newest = listSessions(this.options.paths, this.options.cwd)[0];
      if (newest) resumeId = newest.id;
      else this.state.blocks.push({ kind: "notice", text: "No session to continue in this folder. Starting a new one." });
    }
    const runtime = new AgentRuntime({
      cwd: this.options.cwd,
      paths: this.options.paths,
      ...(this.options.modelSpec ? { modelSpec: this.options.modelSpec } : {}),
      ...(this.options.providerName ? { providerName: this.options.providerName } : {}),
      ...(resumeId ? { resumeId } : {}),
      planMode: this.options.planMode ?? false,
      ...(this.options.tools !== undefined ? { tools: this.options.tools } : {}),
      ...(this.options.maxSteps ? { maxSteps: this.options.maxSteps } : {}),
    });
    this.attachRuntime(runtime);
    if (this.pendingResumePicker) {
      this.pendingResumePicker = false;
      this.openResumePicker();
    }
    this.render();
  }

  private attachRuntime(runtime: AgentRuntime): void {
    this.runtime = runtime;
    runtime.approveHandler = (toolName, args) => {
      return new Promise((resolve) => {
        this.approvalResolve = resolve;
        this.state.approval = { tool: toolName, args };
        this.state.status.state = "waiting";
        this.render();
      });
    };
    this.rebuildTranscriptFromMessages();
    this.state.status.provider = runtime.resolved.providerName;
    this.state.status.model = runtime.resolved.model.id;
    this.state.status.contextWindow = runtime.resolved.model.contextWindow;
    this.state.status.mode = runtime.planMode ? "plan" : "build";
    this.state.status.sessionId = runtime.session.id;
    this.state.status.tokensUsed = estimateTokens(runtime.messages);
    this.state.status.state = "idle";
    this.state.status.git = gitInfoSafe(runtime.cwd);
  }

  private rebuildTranscriptFromMessages(): void {
    if (!this.runtime) return;
    const blocks: Block[] = [];
    const messages = this.runtime.messages;
    for (let i = 0; i < messages.length; i++) {
      const message = messages[i]!;
      if (message.role === "user") {
        blocks.push({ kind: "user", text: message.content });
      } else if (message.role === "assistant") {
        if (message.content.trim() !== "") blocks.push({ kind: "assistant", text: message.content });
        for (const call of message.toolCalls ?? []) {
          let output = "";
          let ok = true;
          for (let j = i + 1; j < messages.length; j++) {
            const other = messages[j]!;
            if (other.role === "tool" && other.toolCallId === call.id) {
              output = other.content;
              ok = !other.isError;
              break;
            }
          }
          blocks.push({
            kind: "tool",
            id: call.id,
            name: call.name,
            args: call.arguments,
            status: output === "" ? "done" : ok ? "done" : "error",
            output,
          });
        }
      } else if (message.role === "tool") {
        const exists = blocks.some((b) => b.kind === "tool" && b.id === message.toolCallId);
        if (!exists) {
          blocks.push({
            kind: "tool",
            id: message.toolCallId,
            name: message.toolName,
            args: "{}",
            status: message.isError ? "error" : "done",
            output: message.content,
          });
        }
      }
    }
    this.state.blocks = blocks;
  }

  // ---------- render and exit ----------

  private render(): void {
    if (this.exited || !this.terminal.isActive) return;
    try {
      const { width, height } = this.terminal.size();
      if (!this.screen || this.screen.width !== width || this.screen.height !== height) {
        this.screen = new Screen(width, height, { palette: theme.palette, mode: detectColorMode() });
      }
      const layout = drawFrame(this.screen, this.state);
      let out = this.screen.render();
      if (layout.showCursor) out += `\x1b[${layout.caretY + 1};${layout.caretX + 1}H\x1b[?25h`;
      else out += "\x1b[?25l";
      this.terminal.write(out);
    } catch {
      // The terminal closed; nothing left to draw.
    }
  }

  private exit(code: number): void {
    if (this.exited) return;
    this.exited = true;
    if (this.spinnerTimer) clearInterval(this.spinnerTimer);
    this.abort?.abort();
    this.terminal.leave();
    this.resolveExit?.(code);
  }

  private exitWithError(error: unknown): void {
    const nozy = error instanceof NozyError ? error : undefined;
    const message = error instanceof Error ? error.message : String(error);
    // Leave the TUI first so the error text stays on the normal screen.
    if (this.spinnerTimer) clearInterval(this.spinnerTimer);
    this.exited = true;
    this.terminal.leave();
    process.stderr.write(`ERROR: ${message}\n`);
    if (nozy?.suggestion) process.stderr.write(`Next step: ${nozy.suggestion}\n`);
    this.resolveExit?.(nozy?.exitCode ?? 1);
  }

  private pushError(error: unknown): void {
    const nozy = error instanceof NozyError ? error : undefined;
    const message = error instanceof Error ? error.message : String(error);
    this.state.blocks.push({ kind: "error", text: nozy?.suggestion ? `${message}\nNext step: ${nozy.suggestion}` : message });
    this.state.status.state = "stopped";
    this.newOutput();
  }

  private newOutput(): void {
    if (this.state.scrollOffset > 0) this.state.newOutput = true;
  }

  private clearApproval(): void {
    this.state.approval = undefined;
    this.approvalResolve = undefined;
  }

  // ---------- keys ----------

  private onKey(key: Key): void {
    if (this.state.approval) {
      // Esc or Ctrl+C on the approval card denies the tool and stops the turn.
      if (key.name === "escape" || key.name === "ctrl-c") {
        const resolve = this.approvalResolve;
        this.clearApproval();
        this.abort?.abort();
        resolve?.("deny");
        this.render();
        return;
      }
      if (key.name === "char" && key.text) {
        const ch = key.text.toLowerCase();
        if (ch === "y" || ch === "n" || ch === "a") {
          const answer = ch === "y" ? "allow-once" : ch === "n" ? "deny" : "session";
          const resolve = this.approvalResolve;
          this.clearApproval();
          this.state.status.state = "thinking";
          resolve?.(answer);
          this.render();
        }
      }
      return;
    }
    if (this.state.overlay) {
      this.onOverlayKey(key);
      return;
    }
    if (key.name === "escape" || key.name === "ctrl-c") {
      if (this.busy) {
        this.cancelTurn();
        return;
      }
      if (key.name === "escape") return;
      this.handleCtrlC();
      return;
    }
    if (this.busy) {
      if (key.name === "pageup") this.scrollBy(-10);
      else if (key.name === "pagedown") this.scrollBy(10);
      else if (key.name === "ctrl-o") this.toggleTools();
      this.render();
      return;
    }
    if (key.name === "pageup") return this.scrollBy(-10);
    if (key.name === "pagedown") return this.scrollBy(10);
    if (key.name === "ctrl-o") return this.toggleTools();
    if (key.name === "tab") return this.togglePlan();

    const composer = this.state.composer;
    switch (key.name) {
      case "char":
      case "paste":
        composer.insert(key.text ?? "");
        break;
      case "enter":
        void this.submit(composer.text);
        return;
      case "newline":
        composer.insert("\n");
        break;
      case "backspace":
        composer.backspace();
        break;
      case "delete":
        composer.delete();
        break;
      case "left":
        composer.moveLeft();
        break;
      case "right":
        composer.moveRight();
        break;
      case "home":
        composer.moveHome();
        break;
      case "end":
        composer.moveEnd();
        break;
      case "ctrl-a":
        composer.moveHome();
        break;
      case "ctrl-e":
        composer.moveEnd();
        break;
      case "ctrl-u":
        composer.killToStart();
        break;
      case "ctrl-k":
        composer.killToEnd();
        break;
      case "ctrl-w":
        composer.deleteWordBackward();
        break;
      case "up":
        if (composer.text.includes("\n")) composer.moveUp();
        else composer.historyPrev();
        break;
      case "down":
        if (composer.text.includes("\n")) composer.moveDown();
        else composer.historyNext();
        break;
      default:
        break;
    }
    this.render();
  }

  private handleCtrlC(): void {
    const now = Date.now();
    if (this.state.composer.text !== "") {
      this.state.composer.clear();
      this.lastCtrlC = now;
      this.render();
      return;
    }
    if (now - this.lastCtrlC < 2000) {
      this.exit(0);
      return;
    }
    this.lastCtrlC = now;
    this.render();
  }

  private scrollBy(delta: number): void {
    const max = Math.max(0, this.state.scrollOffset + delta);
    this.state.scrollOffset = Math.min(max, 10_000);
    if (delta < 0 && this.state.scrollOffset === 0) this.state.newOutput = false;
    this.render();
  }

  private toggleTools(): void {
    if (this.state.expandAll) {
      this.state.expandAll = false;
      this.state.expandedTools.clear();
    } else {
      this.state.expandAll = true;
    }
    this.render();
  }

  private togglePlan(): void {
    if (!this.runtime) return;
    const next = !this.runtime.planMode;
    this.runtime.setPlanMode(next);
    this.state.status.mode = next ? "plan" : "build";
    this.state.blocks.push({ kind: "notice", text: next ? "Plan mode on: read-only tools only." : "Build mode on: risky tools ask first." });
    this.newOutput();
    this.render();
  }

  private cancelTurn(): void {
    if (!this.abort) return;
    this.abort.abort();
    this.state.status.detail = "stopping";
    this.render();
  }

  // ---------- overlays ----------

  private onOverlayKey(key: Key): void {
    const overlay = this.state.overlay;
    if (!overlay) return;
    if (overlay.kind === "help") {
      if (key.name === "escape" || key.name === "enter" || key.name === "ctrl-c" || (key.name === "char" && key.text === "q")) {
        this.state.overlay = undefined;
        this.render();
      }
      return;
    }
    if (overlay.kind === "confirm-clear") {
      const ch = key.name === "char" ? (key.text ?? "").toLowerCase() : "";
      if (ch === "y" || key.name === "enter") {
        this.state.overlay = undefined;
        this.state.blocks = [];
        this.state.scrollOffset = 0;
        this.state.status.tokensUsed = 0;
        if (this.runtime) {
          this.runtime.newSession();
          this.state.status.sessionId = this.runtime.session.id;
        }
        this.state.blocks.push({ kind: "notice", text: "Started a new session." });
        this.render();
      } else if (ch === "n" || key.name === "escape") {
        this.state.overlay = undefined;
        this.render();
      }
      return;
    }
    if (overlay.kind === "trust") {
      const ch = key.name === "char" ? (key.text ?? "").toLowerCase() : "";
      if (ch === "y" || key.name === "enter") {
        this.state.overlay = undefined;
        this.afterTrust(true);
      } else if (ch === "n" || key.name === "escape") {
        this.state.overlay = undefined;
        this.afterTrust(false);
      }
      return;
    }
    if (overlay.kind === "provider") {
      this.onProviderKey(key);
      return;
    }

    const listLength =
      overlay.kind === "model" ? this.state.overlayItems.models.length : overlay.kind === "resume" ? this.state.overlayItems.sessions.length : this.state.overlayItems.prompts.length;
    if (key.name === "escape" || key.name === "ctrl-c") {
      this.state.overlay = undefined;
      this.render();
      return;
    }
    if (key.name === "up" || key.name === "down") {
      if (listLength > 0) {
        const delta = key.name === "up" ? -1 : 1;
        overlay.index = (overlay.index + delta + listLength) % listLength;
      }
      this.render();
      return;
    }
    if (key.name === "enter") {
      if (overlay.kind === "model") {
        const choice = this.state.overlayItems.models[overlay.index];
        if (choice && this.runtime) {
          try {
            const info = this.runtime.setModel(`${choice.provider}/${choice.model}`);
            this.state.status.provider = info.provider;
            this.state.status.model = info.model;
            this.state.status.contextWindow = info.contextWindow;
            this.state.blocks.push({ kind: "notice", text: `Model: ${info.provider}/${info.model}` });
            this.newOutput();
          } catch (error) {
            this.pushError(error);
          }
        }
        this.state.overlay = undefined;
        this.render();
      } else if (overlay.kind === "resume") {
        const meta = this.state.overlayItems.sessions[overlay.index];
        if (meta && this.runtime) {
          try {
            this.runtime.resumeSession(meta.id);
            this.attachRuntime(this.runtime);
          } catch (error) {
            this.pushError(error);
          }
        }
        this.state.overlay = undefined;
        this.render();
      } else if (overlay.kind === "prompts") {
        const name = this.state.overlayItems.prompts[overlay.index];
        this.state.overlay = undefined;
        if (name) {
          this.state.composer.setText(`/${name} `);
          this.state.composer.cursor = this.state.composer.text.length;
        }
        this.render();
      }
    }
  }

  private onProviderKey(key: Key): void {
    const overlay = this.state.overlay;
    if (!overlay || overlay.kind !== "provider") return;
    const items = this.state.overlayItems.providers;
    if (overlay.stage === "testing") return; // wait for the test to finish
    if (key.name === "escape" || key.name === "ctrl-c") {
      if (overlay.stage !== "pick") {
        overlay.stage = "pick";
        overlay.key = "";
        overlay.error = undefined;
        this.render();
      } else if (this.runtime) {
        this.state.overlay = undefined;
        this.render();
      } else {
        // With no provider configured there is nothing to run. Leave cleanly with a usage error.
        this.terminal.leave();
        if (!this.exited) {
          this.exited = true;
          if (this.spinnerTimer) clearInterval(this.spinnerTimer);
          process.stderr.write("ERROR: No model provider configured.\nNext step: set OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, or OPENAI_COMPATIBLE_API_KEY, then run nozy again.\n");
          this.resolveExit?.(2);
        }
      }
      return;
    }
    if (overlay.stage === "pick") {
      if (key.name === "up" || key.name === "down") {
        if (items.length > 0) overlay.providerIndex = (overlay.providerIndex + (key.name === "up" ? -1 : 1) + items.length) % items.length;
        this.render();
      } else if (key.name === "enter") {
        const picked = items[overlay.providerIndex];
        if (!picked) return;
        if (picked.setup) {
          overlay.stage = "url";
          overlay.baseUrl = picked.baseUrl;
          overlay.model = picked.model;
          overlay.key = "";
          overlay.error = undefined;
          this.render();
        } else if (!picked.needsKey && picked.hasKey === false) {
          void this.saveProviderAndContinue(picked.name, "");
        } else {
          overlay.stage = "key";
          overlay.baseUrl = picked.baseUrl;
          overlay.model = picked.model;
          overlay.key = "";
          overlay.error = undefined;
          this.render();
        }
      }
      return;
    }
    // stages "url", "model", and "key"
    const field = overlay.stage === "url" ? "baseUrl" : overlay.stage === "model" ? "model" : "key";
    let value = overlay[field];
    if (key.name === "char" && key.text) {
      if (value.length < 500) value += key.text;
      overlay.error = undefined;
    } else if (key.name === "paste" && key.text) {
      value = (value + key.text.trim()).slice(0, 500);
      overlay.error = undefined;
    } else if (key.name === "backspace") {
      value = value.slice(0, -1);
    } else if (key.name === "enter") {
      if (overlay.stage === "url") {
        const url = value.trim();
        if (!/^https?:\/\/[^\s]+$/i.test(url)) {
          overlay.error = "Enter a full URL that starts with http:// or https://";
          this.render();
          return;
        }
        overlay.baseUrl = url;
        overlay.error = undefined;
        overlay.stage = "model";
        this.render();
        return;
      }
      if (overlay.stage === "model") {
        const model = value.trim();
        if (model === "") {
          overlay.error = "Enter a model id.";
          this.render();
          return;
        }
        overlay.model = model;
        overlay.error = undefined;
        const picked = items[overlay.providerIndex];
        if (picked) picked.needsKey = !isLocalUrl(overlay.baseUrl);
        overlay.stage = "key";
        this.render();
        return;
      }
      const picked = items[overlay.providerIndex];
      if (!picked) return;
      if (value.trim() === "" && picked.needsKey) {
        overlay.error = "Paste an API key first.";
        this.render();
        return;
      }
      overlay.key = value;
      void this.testAndSave(picked, value.trim());
      return;
    }
    overlay[field] = value;
    this.render();
  }

  private async testAndSave(picked: ProviderChoice, key: string): Promise<void> {
    const overlay = this.state.overlay;
    if (!overlay || overlay.kind !== "provider") return;
    const setup = picked.setup ? { baseUrl: overlay.baseUrl, model: overlay.model } : undefined;
    overlay.stage = "testing";
    overlay.error = undefined;
    this.render();
    const result = await testKey(this.options.cwd, this.options.paths, picked, key, setup);
    const current = this.state.overlay;
    if (!current || current.kind !== "provider") return;
    if (!result.ok) {
      current.stage = "key";
      current.error = result.message ?? "The key test failed.";
      this.render();
      return;
    }
    if (setup) {
      try {
        saveCompatibleModel(setup.baseUrl, setup.model, this.options.paths);
      } catch (error) {
        this.pushError(error);
        this.state.overlay = undefined;
        this.render();
        return;
      }
    }
    await this.saveProviderAndContinue(picked.name, key);
  }

  private async saveProviderAndContinue(providerName: string, key: string): Promise<void> {
    try {
      const models = loadModels(this.options.cwd, this.options.paths, isTrusted(this.options.cwd, this.options.paths));
      const firstModel = models[providerName]?.models[0]?.id;
      const saved = loadSavedConfig(this.options.paths);
      const keys = { ...(saved.keys ?? {}), ...(key !== "" ? { [providerName]: key } : {}) };
      saveSavedConfig({ provider: providerName, ...(firstModel ? { model: firstModel } : {}), keys }, this.options.paths);
      this.state.overlay = undefined;
      this.startRuntime();
    } catch (error) {
      this.pushError(error);
      this.state.overlay = undefined;
      this.render();
    }
  }

  private openProviderPicker(): void {
    const trusted = isTrusted(this.options.cwd, this.options.paths);
    const models = loadModels(this.options.cwd, this.options.paths, trusted);
    const saved = loadSavedConfig(this.options.paths);
    const items: ProviderChoice[] = Object.entries(models).map(([name, config]) => ({
      name,
      needsKey: !isLocalUrl(config.baseUrl),
      hasKey: Boolean((config.apiKeyEnv ? process.env[config.apiKeyEnv] : undefined) || saved.keys?.[name]),
      baseUrl: config.baseUrl,
      model: config.models[0]?.id ?? "",
      // The OpenAI-compatible provider needs a base URL and model before it can run.
      ...(name === COMPATIBLE_PROVIDER && (config.baseUrl === "" || config.models.length === 0) ? { setup: true } : {}),
    }));
    this.state.overlayItems.providers = items;
    this.state.overlay = { kind: "provider", stage: "pick", providerIndex: 0, key: "", baseUrl: "", model: "" };
    this.render();
  }

  private openModelPicker(): void {
    if (!this.runtime) return;
    const models = loadModels(this.options.cwd, this.options.paths, this.runtime.trusted);
    const items = Object.entries(models).flatMap(([provider, config]) => config.models.map((model) => ({ provider, model: model.id, contextWindow: model.contextWindow })));
    const currentIndex = items.findIndex((item) => item.provider === this.state.status.provider && item.model === this.state.status.model);
    this.state.overlayItems.models = items;
    this.state.overlay = { kind: "model", index: Math.max(0, currentIndex) };
    this.render();
  }

  private openResumePicker(): void {
    const sessions = listSessions(this.options.paths, this.options.cwd);
    this.state.overlayItems.sessions = sessions;
    if (sessions.length === 0) {
      this.state.blocks.push({ kind: "notice", text: "No sessions in this folder yet." });
      this.render();
      return;
    }
    this.state.overlay = { kind: "resume", index: 0 };
    this.render();
  }

  private openPrompts(): void {
    if (!this.runtime) return;
    this.state.overlayItems.prompts = [...this.runtime.prompts.keys()].sort();
    this.state.overlay = { kind: "prompts", index: 0 };
    this.render();
  }

  // ---------- commands and turns ----------

  private async handleCommand(text: string): Promise<boolean> {
    const match = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
    if (!match) return false;
    const name = match[1]!;
    const rest = (match[2] ?? "").trim();
    const runtime = this.runtime;

    if (name === "help") {
      this.state.overlay = { kind: "help" };
      this.render();
      return true;
    }
    if (name === "quit" || name === "exit") {
      this.exit(0);
      return true;
    }
    if (name === "model") {
      if (!runtime) return true;
      if (rest === "") {
        this.openModelPicker();
        return true;
      }
      try {
        const info = runtime.setModel(rest);
        this.state.status.provider = info.provider;
        this.state.status.model = info.model;
        this.state.status.contextWindow = info.contextWindow;
        this.state.blocks.push({ kind: "notice", text: `Model: ${info.provider}/${info.model}` });
        this.newOutput();
      } catch (error) {
        this.pushError(error);
      }
      this.render();
      return true;
    }
    if (name === "clear") {
      this.state.overlay = { kind: "confirm-clear" };
      this.render();
      return true;
    }
    if (name === "prompts") {
      this.openPrompts();
      return true;
    }
    if (name === "compact") {
      if (!runtime) return true;
      this.busy = true;
      this.state.status.state = "thinking";
      this.abort = new AbortController();
      const signal = this.abort.signal;
      this.render();
      try {
        const result = await runtime.compactNow(rest === "" ? undefined : rest, signal);
        this.state.blocks.push({ kind: "compaction", before: result.beforeTokens, after: result.afterTokens });
        this.state.status.tokensUsed = estimateTokens(runtime.messages);
        this.state.status.state = "idle";
      } catch (error) {
        if (signal.aborted) {
          this.state.blocks.push({ kind: "notice", text: "Compaction stopped." });
          this.state.status.state = "stopped";
        } else {
          this.pushError(error);
        }
      }
      this.busy = false;
      this.abort = undefined;
      this.newOutput();
      this.render();
      return true;
    }
    if (["help", "model", "clear", "compact", "prompts", "quit", "exit"].includes(name)) return true;

    // Project prompt command: /review, /test, ... from .nozy/prompts/*.md
    if (runtime && runtime.prompts.has(name)) return false;
    this.state.blocks.push({ kind: "error", text: `Unknown command /${name}.\nTry /help to see the commands.` });
    this.newOutput();
    this.render();
    return true;
  }

  private async submit(input: string): Promise<void> {
    if (this.busy || !this.runtime) return;
    const trimmed = input.trim();
    if (trimmed === "") return;
    const runtime = this.runtime;
    this.state.composer.pushHistory(trimmed);
    this.state.composer.clear();
    this.state.scrollOffset = 0;
    this.state.newOutput = false;

    if (trimmed.startsWith("/")) {
      if (await this.handleCommand(trimmed)) return;
    }

    const text = expandPromptCommand(trimmed, runtime.prompts) ?? trimmed;
    this.state.blocks.push({ kind: "user", text });
    this.busy = true;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.state.status.state = "thinking";
    this.state.status.detail = undefined;
    this.state.status.tokensUsed = estimateTokens(runtime.messages) + Math.ceil(text.length / 4);
    this.render();

    let currentAssistant: Extract<Block, { kind: "assistant" }> | null = null;
    const findTool = (id: string): ToolBlock | undefined => this.state.blocks.find((b): b is ToolBlock => b.kind === "tool" && b.id === id);
    const onEvent = (event: Parameters<Parameters<AgentRuntime["turn"]>[1]>[0]): void => {
      if (event.type === "text_delta") {
        if (!currentAssistant) {
          currentAssistant = { kind: "assistant", text: "", streaming: true };
          this.state.blocks.push(currentAssistant);
        }
        currentAssistant.text += event.text;
        this.state.status.tokensUsed += Math.ceil(event.text.length / 4);
        this.newOutput();
      } else if (event.type === "tool_start") {
        if (currentAssistant) currentAssistant.streaming = false;
        currentAssistant = null;
        this.state.blocks.push({ kind: "tool", id: event.call.id, name: event.call.name, args: event.call.arguments, status: "running", output: "" });
        this.state.status.state = "running";
        this.state.status.detail = event.call.name;
        this.newOutput();
      } else if (event.type === "tool_end") {
        const block = findTool(event.call.id);
        if (block) {
          block.status = event.ok ? "done" : event.blocked ? "blocked" : "error";
          block.output = event.output;
          block.durationMs = event.durationMs;
        }
        this.state.status.state = "thinking";
        this.state.status.detail = undefined;
        this.newOutput();
      } else if (event.type === "compaction") {
        this.state.blocks.push({ kind: "compaction", before: event.beforeTokens, after: event.afterTokens });
        this.state.status.tokensUsed = estimateTokens(runtime.messages);
        this.newOutput();
      } else if (event.type === "notice") {
        this.state.blocks.push({ kind: "notice", text: event.message });
        this.newOutput();
      }
      this.render();
    };

    try {
      const result = await runtime.turn(text, onEvent, signal);
      if (currentAssistant) (currentAssistant as Extract<Block, { kind: "assistant" }>).streaming = false;
      this.state.status.tokensUsed = estimateTokens(runtime.messages);
      if (result.error) {
        this.pushError(result.error);
      } else if (result.stopReason === "cancelled") {
        this.state.blocks.push({ kind: "notice", text: "Stopped. Partial work is saved." });
        this.state.status.state = "stopped";
      } else if (result.stopReason === "step_limit") {
        this.state.blocks.push({ kind: "notice", text: `Step limit reached (${runtime.maxSteps} steps). Work is not done.` });
        this.state.status.state = "stopped";
      } else if (result.stopReason === "loop_guard") {
        this.state.status.state = "stopped";
      } else if (result.stopReason === "max_tokens") {
        this.state.blocks.push({ kind: "notice", text: "Answer was cut at the max token limit. Ask Nozy to continue." });
        this.state.status.state = "stopped";
      } else {
        this.state.status.state = result.blocked ? "stopped" : "idle";
      }
    } catch (error) {
      if (currentAssistant) (currentAssistant as Extract<Block, { kind: "assistant" }>).streaming = false;
      this.pushError(error);
    }
    this.clearApproval();
    this.busy = false;
    this.abort = undefined;
    this.state.status.detail = undefined;
    this.newOutput();
    this.render();
  }
}

function gitInfoSafe(cwd: string): { branch: string; dirty: boolean } | undefined {
  try {
    const branch = Bun.spawnSync(["git", "rev-parse", "--abbrev-ref", "HEAD"], { cwd, stdout: "pipe", stderr: "pipe", timeout: 2000 });
    if (branch.exitCode !== 0) return undefined;
    const name = branch.stdout.toString().trim();
    const status = Bun.spawnSync(["git", "status", "--porcelain"], { cwd, stdout: "pipe", stderr: "pipe", timeout: 2000 });
    return { branch: name, dirty: status.exitCode === 0 && status.stdout.toString().trim() !== "" };
  } catch {
    return undefined;
  }
}

async function testKey(cwd: string, paths: NozyPaths, picked: ProviderChoice, key: string, custom?: { baseUrl: string; model: string }): Promise<{ ok: boolean; message?: string }> {
  try {
    let config: ProviderConfig | undefined;
    if (custom) {
      config = {
        name: COMPATIBLE_PROVIDER,
        kind: "openai-chat",
        baseUrl: custom.baseUrl,
        apiKeyEnv: "OPENAI_COMPATIBLE_API_KEY",
        models: [{ id: custom.model, contextWindow: 128_000 }],
      };
    } else {
      config = loadModels(cwd, paths, isTrusted(cwd, paths))[picked.name];
    }
    if (!config) return { ok: false, message: `Unknown provider ${picked.name}.` };
    const provider = createProvider(config, key);
    const model = config.models[0]?.id;
    if (!model) return { ok: false, message: "This provider has no models." };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      await provider.stream({ model, system: "", messages: [{ role: "user", content: "Reply with OK." }], tools: [], maxTokens: 16, signal: controller.signal }, () => {});
      return { ok: true };
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export { App };
