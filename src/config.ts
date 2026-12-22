import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import { NozyError } from "./errors.ts";

export type ProviderKind = "openai-responses" | "openai-chat" | "anthropic" | "gemini";

export interface ModelInfo {
  id: string;
  contextWindow: number;
}

export interface ProviderConfig {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKeyEnv: string;
  models: ModelInfo[];
}

export const DEFAULT_PROVIDERS: Record<string, ProviderConfig> = {
  openai: {
    name: "openai",
    kind: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    models: [
      { id: "gpt-6.3-astra", contextWindow: 200_000 },
      { id: "gpt-6.2-sol", contextWindow: 128_000 },
    ],
  },
  anthropic: {
    name: "anthropic",
    kind: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    models: [
      { id: "claude-sonnet-5-5", contextWindow: 200_000 },
      { id: "claude-opus-5-5", contextWindow: 200_000 },
      { id: "claude-haiku-5-5", contextWindow: 200_000 },
    ],
  },
  gemini: {
    name: "gemini",
    kind: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    apiKeyEnv: "GEMINI_API_KEY",
    models: [
      { id: "gemini-4-hydrogen", contextWindow: 1_000_000 },
      { id: "gemini-4-neon", contextWindow: 1_000_000 },
    ],
  },
  // Any OpenAI-compatible endpoint (OpenRouter, Ollama, LM Studio, Groq, ...).
  // Set the base URL with OPENAI_COMPATIBLE_BASE_URL, the TUI picker, or models.json.
  "openai-compatible": {
    name: "openai-compatible",
    kind: "openai-chat",
    baseUrl: "",
    apiKeyEnv: "OPENAI_COMPATIBLE_API_KEY",
    models: [],
  },
};

export const COMPATIBLE_PROVIDER = "openai-compatible";

export interface NozyPaths {
  home: string;
  nozyDir: string;
  configFile: string;
  modelsFile: string;
  sessionsDir: string;
  toolOutputDir: string;
}

export function nozyPaths(env: Record<string, string | undefined> = process.env): NozyPaths {
  const home = env.NOZY_HOME && env.NOZY_HOME.trim() !== "" ? resolve(env.NOZY_HOME) : join(homedir(), ".nozy");
  return {
    home,
    nozyDir: home,
    configFile: join(home, "config.json"),
    modelsFile: join(home, "models.json"),
    sessionsDir: join(home, "sessions"),
    toolOutputDir: join(home, "tool-output"),
  };
}

export function workspaceRoot(cwd: string): string {
  const absolute = resolve(cwd);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

/** Short key for a project folder: readable basename + hash of the real path. */
export function projectKey(cwd: string): string {
  const root = workspaceRoot(cwd);
  const hash = new Bun.CryptoHasher("sha256").update(root).digest("hex").slice(0, 8);
  const readable = basename(root).replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 32) || "root";
  return `${readable}-${hash}`;
}

// ---------- models.json and config.json ----------

const modelEntrySchema = z.union([
  z.string().min(1),
  z.object({
    id: z.string().min(1),
    contextWindow: z.number().int().positive().optional(),
  }),
]);

const providerFileSchema = z.object({
  kind: z.enum(["openai-responses", "openai-chat", "anthropic", "gemini"]).optional(),
  baseUrl: z.string().min(1).optional(),
  apiKeyEnv: z.string().optional(),
  models: z.array(modelEntrySchema).optional(),
});

const modelsFileSchema = z.object({
  providers: z.record(z.string(), providerFileSchema).default({}),
});

type ModelsFile = z.infer<typeof modelsFileSchema>;

export interface SavedConfig {
  provider?: string;
  model?: string;
  keys?: Record<string, string>;
}

const savedConfigSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  keys: z.record(z.string(), z.string()).optional(),
});

function readJson(path: string): unknown {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new NozyError("CONFIG_INVALID", `Could not read ${path}: ${(error as Error).message}`, 2, "Fix the JSON file, then try again.");
  }
}

export function loadModels(
  cwd: string,
  paths: NozyPaths = nozyPaths(),
  trusted = isTrusted(cwd, paths),
  env: Record<string, string | undefined> = process.env,
): Record<string, ProviderConfig> {
  const result: Record<string, ProviderConfig> = {};
  for (const [name, config] of Object.entries(DEFAULT_PROVIDERS)) {
    result[name] = { ...config, models: config.models.map((m) => ({ ...m })) };
  }
  const envBaseUrl = env.OPENAI_COMPATIBLE_BASE_URL?.trim();
  if (envBaseUrl) result[COMPATIBLE_PROVIDER]!.baseUrl = envBaseUrl;

  const merge = (file: string): void => {
    const raw = readJson(file);
    if (raw === undefined) return;
    const parsed = modelsFileSchema.safeParse(raw);
    if (!parsed.success) {
      throw new NozyError("CONFIG_INVALID", `Invalid models file ${file}: ${parsed.error.issues[0]?.message ?? "bad shape"}`, 2, "Check the providers shape in models.json.");
    }
    applyModelsFile(result, parsed.data);
  };

  merge(paths.modelsFile);
  // A project models.json can change baseUrl (and so receive the API key). Load it only when trusted.
  if (trusted) merge(join(cwd, ".nozy", "models.json"));
  return result;
}

function applyModelsFile(target: Record<string, ProviderConfig>, file: ModelsFile): void {
  for (const [name, partial] of Object.entries(file.providers)) {
    const existing = target[name];
    const base: ProviderConfig = existing ?? {
      name,
      kind: "openai-chat",
      baseUrl: "",
      apiKeyEnv: "",
      models: [],
    };
    const models: ModelInfo[] = [];
    const seen = new Set<string>();
    const add = (model: ModelInfo): void => {
      if (seen.has(model.id)) return;
      seen.add(model.id);
      models.push(model);
    };
    for (const entry of partial.models ?? []) {
      if (typeof entry === "string") add({ id: entry, contextWindow: existing?.models.find((m) => m.id === entry)?.contextWindow ?? 128_000 });
      else add({ id: entry.id, contextWindow: entry.contextWindow ?? existing?.models.find((m) => m.id === entry.id)?.contextWindow ?? 128_000 });
    }
    // Keep default models when a provider only changes its key env or URL.
    if ((partial.models ?? []).length === 0) {
      for (const model of base.models) add(model);
    }
    if (base.baseUrl === "" && !partial.baseUrl) {
      throw new NozyError("CONFIG_INVALID", `Provider "${name}" needs a baseUrl.`, 2, `Add "baseUrl" for "${name}" in models.json.`);
    }
    target[name] = {
      name,
      kind: partial.kind ?? base.kind,
      baseUrl: partial.baseUrl ?? base.baseUrl,
      apiKeyEnv: partial.apiKeyEnv ?? base.apiKeyEnv,
      models,
    };
  }
}

/** Save an OpenAI-compatible endpoint (base URL + model) to ~/.nozy/models.json. */
export function saveCompatibleModel(
  baseUrl: string,
  model: string,
  paths: NozyPaths = nozyPaths(),
  contextWindow = 128_000,
): void {
  const raw = readJson(paths.modelsFile);
  let providers: Record<string, Record<string, unknown>> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const existing = (raw as { providers?: unknown }).providers;
    if (existing && typeof existing === "object" && !Array.isArray(existing)) providers = { ...(existing as Record<string, Record<string, unknown>>) };
  }
  const previous = providers[COMPATIBLE_PROVIDER];
  const prev = previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {};
  providers[COMPATIBLE_PROVIDER] = {
    ...prev,
    baseUrl,
    apiKeyEnv: typeof prev.apiKeyEnv === "string" ? prev.apiKeyEnv : DEFAULT_PROVIDERS[COMPATIBLE_PROVIDER]!.apiKeyEnv,
    models: [{ id: model, contextWindow }],
  };
  mkdirSync(paths.nozyDir, { recursive: true });
  writeFileSync(paths.modelsFile, `${JSON.stringify({ providers }, null, 2)}\n`, "utf8");
}

export function loadSavedConfig(paths: NozyPaths = nozyPaths()): SavedConfig {
  const raw = readJson(paths.configFile);
  if (raw === undefined) return {};
  const parsed = savedConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

export function saveSavedConfig(config: SavedConfig, paths: NozyPaths = nozyPaths()): void {
  mkdirSync(paths.nozyDir, { recursive: true });
  writeFileSync(paths.configFile, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

export function isLocalUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);
}

export interface ResolvedModel {
  providerName: string;
  provider: ProviderConfig;
  model: ModelInfo;
  apiKey: string;
}

export interface ResolveOptions {
  modelSpec?: string;
  providerName?: string;
  cwd: string;
  env?: Record<string, string | undefined>;
  paths?: NozyPaths;
}

export function resolveModel(options: ResolveOptions): ResolvedModel {
  const env = options.env ?? process.env;
  const paths = options.paths ?? nozyPaths(env);
  const providers = loadModels(options.cwd, paths, isTrusted(options.cwd, paths), env);
  const saved = loadSavedConfig(paths);

  let providerName = options.providerName ?? (env.NOZY_PROVIDER?.trim() || undefined) ?? saved.provider;
  let modelId: string | undefined;

  const spec = options.modelSpec?.trim();
  if (spec) {
    const slash = spec.indexOf("/");
    if (slash > 0) {
      const maybeProvider = spec.slice(0, slash);
      if (providers[maybeProvider]) {
        providerName = maybeProvider;
        modelId = spec.slice(slash + 1);
      } else {
        modelId = spec;
      }
    } else {
      modelId = spec;
    }
  }

  if (!providerName) {
    for (const [name, provider] of Object.entries(providers)) {
      if (provider.apiKeyEnv && env[provider.apiKeyEnv]) {
        providerName = name;
        break;
      }
    }
  }
  if (!providerName) {
    throw new NozyError(
      "NO_PROVIDER",
      "No model provider is configured.",
      2,
      "Set OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, or OPENAI_COMPATIBLE_API_KEY, or pass --provider. You can also run nozy once in a terminal to pick one.",
    );
  }

  const provider = providers[providerName];
  if (!provider) {
    throw new NozyError("UNKNOWN_PROVIDER", `Unknown provider "${providerName}".`, 2, `Available providers: ${Object.keys(providers).join(", ")}.`);
  }
  if (provider.baseUrl === "") throw missingBaseUrl(providerName);

  // If no model was given, find a bare model id across providers, then use saved config or provider default.
  if (!modelId && !spec) modelId = saved.model;
  let model: ModelInfo | undefined;
  if (modelId) {
    model = provider.models.find((m) => m.id === modelId);
    if (!model) {
      for (const candidate of Object.values(providers)) {
        const found = candidate.models.find((m) => m.id === modelId);
        if (found) {
          providerName = candidate.name;
          model = found;
          break;
        }
      }
    }
  }
  if (!model && modelId && provider.kind === "openai-chat" && provider.baseUrl !== "") {
    // Any model name works on an OpenAI-compatible endpoint; models.json is not required.
    model = { id: modelId, contextWindow: 128_000 };
  }
  if (!model) {
    model = provider.models[0];
  }
  if (!model) {
    throw new NozyError("NO_MODEL", `Provider "${providerName}" has no models.`, 2, `Pass --model <id>, or add a model to "${providerName}" in models.json.`);
  }

  const active = providers[providerName]!;
  if (active.baseUrl === "") throw missingBaseUrl(providerName);
  const apiKey = (active.apiKeyEnv ? env[active.apiKeyEnv] : undefined) ?? saved.keys?.[providerName] ?? "";
  if (!apiKey && !isLocalUrl(active.baseUrl)) {
    throw new NozyError(
      "MISSING_KEY",
      `Missing API key for provider "${providerName}"${active.apiKeyEnv ? ` (${active.apiKeyEnv})` : ""}.`,
      2,
      active.apiKeyEnv ? `Set ${active.apiKeyEnv} or pass a key in the first-run picker.` : "Set apiKeyEnv, use a local URL, or add the key to config.json.",
    );
  }

  return { providerName, provider: active, model, apiKey };
}

function missingBaseUrl(providerName: string): NozyError {
  return new NozyError(
    "CONFIG_INVALID",
    `Provider "${providerName}" has no base URL.`,
    2,
    "Set OPENAI_COMPATIBLE_BASE_URL, add baseUrl in ~/.nozy/models.json, or run nozy in a terminal to add an OpenAI-compatible API.",
  );
}

// ---------- policy ----------

export type ToolPolicy = "allow" | "ask" | "deny";

export interface Policy {
  tools: Record<string, ToolPolicy>;
  bash: { allow: string[]; deny: string[] };
}

export const DEFAULT_POLICY: Policy = {
  tools: {
    read: "allow",
    grep: "allow",
    glob: "allow",
    write: "ask",
    edit: "ask",
    bash: "ask",
  },
  bash: {
    allow: ["git status*", "git diff*", "bun test*"],
    deny: ["rm -rf*", "rm -fr*", "rm -r -f*", "rm -f -r*", "rm -Rf*", "rm -rf *", "git push*", "sudo *", "shutdown*", "reboot*", "format *", "mkfs*"],
  },
};

/** True when a command has no shell control characters that could chain or hide another command. */
export function isSimpleShellCommand(command: string): boolean {
  return !/[;&|<>`$(){}\[\]\r\n]/.test(command);
}

const policySchema = z.object({
  tools: z.record(z.string(), z.enum(["allow", "ask", "deny"])).optional(),
  bash: z
    .object({
      allow: z.array(z.string()).optional(),
      deny: z.array(z.string()).optional(),
    })
    .optional(),
});

export function loadPolicy(cwd: string, trusted = true): Policy {
  const file = join(cwd, ".nozy", "policy.json");
  // Untrusted project policy files are ignored so a repo cannot relax its own rules.
  if (!trusted || !existsSync(file)) return structuredClonePolicy(DEFAULT_POLICY);
  const raw = readJson(file);
  const parsed = policySchema.safeParse(raw);
  if (!parsed.success) {
    throw new NozyError("POLICY_INVALID", `Invalid policy file .nozy/policy.json: ${parsed.error.issues[0]?.message ?? "bad shape"}`, 2, "Fix .nozy/policy.json, then try again.");
  }
  return {
    tools: { ...DEFAULT_POLICY.tools, ...(parsed.data.tools ?? {}) },
    bash: {
      allow: parsed.data.bash?.allow ?? [...DEFAULT_POLICY.bash.allow],
      deny: parsed.data.bash?.deny ?? [...DEFAULT_POLICY.bash.deny],
    },
  };
}

function structuredClonePolicy(policy: Policy): Policy {
  return { tools: { ...policy.tools }, bash: { allow: [...policy.bash.allow], deny: [...policy.bash.deny] } };
}

/** Glob with `*` only; matches the whole string. */
export function matchPattern(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(value);
}

// ---------- project trust ----------

const trustFileSchema = z.object({
  projects: z.record(z.string(), z.object({ path: z.string(), trustedAt: z.string() })).default({}),
});

export interface TrustStore {
  projects: Record<string, { path: string; trustedAt: string }>;
}

function trustFile(paths: NozyPaths): string {
  return join(paths.nozyDir, "trust.json");
}

function loadTrustStore(paths: NozyPaths): TrustStore {
  const raw = readJson(trustFile(paths));
  if (raw === undefined) return { projects: {} };
  const parsed = trustFileSchema.safeParse(raw);
  return parsed.success ? parsed.data : { projects: {} };
}

/** True when the project .nozy folder was trusted on this machine. */
export function isTrusted(cwd: string, paths: NozyPaths = nozyPaths()): boolean {
  const store = loadTrustStore(paths);
  return store.projects[projectKey(cwd)] !== undefined;
}

export function trustProject(cwd: string, paths: NozyPaths = nozyPaths()): void {
  const store = loadTrustStore(paths);
  store.projects[projectKey(cwd)] = { path: workspaceRoot(cwd), trustedAt: new Date().toISOString() };
  mkdirSync(paths.nozyDir, { recursive: true });
  writeFileSync(trustFile(paths), `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

/** True when the project has a .nozy folder with files that run code or change rules. */
export function hasProjectConfig(cwd: string): boolean {
  const dir = join(cwd, ".nozy");
  return ["hooks.json", "policy.json", "models.json"].some((name) => existsSync(join(dir, name))) || existsSync(join(dir, "prompts"));
}

// ---------- git info ----------

export interface GitInfo {
  branch: string;
  dirty: boolean;
}

export function gitInfo(cwd: string): GitInfo | undefined {
  try {
    const branchProc = Bun.spawnSync(["git", "rev-parse", "--abbrev-ref", "HEAD"], { cwd, stdout: "pipe", stderr: "pipe", timeout: 2000 });
    if (branchProc.exitCode !== 0) return undefined;
    const branch = branchProc.stdout.toString().trim();
    const statusProc = Bun.spawnSync(["git", "status", "--porcelain"], { cwd, stdout: "pipe", stderr: "pipe", timeout: 2000 });
    const dirty = statusProc.exitCode === 0 && statusProc.stdout.toString().trim() !== "";
    return { branch, dirty };
  } catch {
    return undefined;
  }
}

// ---------- paths helpers for tool output ----------

export function sessionToolOutputDir(sessionId: string, paths: NozyPaths = nozyPaths()): string {
  return join(paths.toolOutputDir, sessionId);
}

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

export function parentDir(file: string): string {
  return dirname(file);
}
