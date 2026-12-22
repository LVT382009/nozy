import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataEvent, loadEnv, makeTempProject, responsesStream, sseResponse, writeModelsOverride, type TempProject } from "./helpers.ts";
import { AgentRuntime } from "../src/runtime.ts";
import { createToolRegistry, decideTool, runTool, type ToolContext } from "../src/tools/index.ts";
import { DEFAULT_POLICY, isSimpleShellCommand, loadPolicy, nozyPaths, resolveModel, saveCompatibleModel, trustProject, type Policy } from "../src/config.ts";
import { appendEvent, createSession, loadSession, rebuildMessages, listSessions } from "../src/session.ts";
import { parseHookFile, expandPrompt, expandPromptCommand, loadHooks } from "../src/hooks.ts";
import { runHeadless } from "../src/headless.ts";
import { nozyPathsFor } from "./helpers.ts";
import type { AgentEvent } from "../src/types.ts";
import { buildSystemPrompt, shellNote } from "../src/prompt.ts";

let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let respond: () => Response;
let chatRespond: () => Response = () => new Response("not found", { status: 404 });
let requests: any[] = [];

beforeAll(() => {
  process.env.NOZY_RETRY_DELAY_MS = "1";
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = await req.json().catch(() => ({}));
      requests.push({ path: url.pathname, body });
      if (url.pathname === "/responses") return respond();
      if (url.pathname === "/chat/completions") return chatRespond();
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server.stop(true);
});

let temp: TempProject;

beforeEach(() => {
  temp = makeTempProject();
  writeModelsOverride(temp.home, baseUrl);
  requests = [];
});

afterEach(() => {
  temp.cleanup();
});

function runtimeFor(extra: Partial<ConstructorParameters<typeof AgentRuntime>[0]> = {}): AgentRuntime {
  return new AgentRuntime({ cwd: temp.cwd, env: loadEnv(temp.home), ...extra });
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    workspace: temp.cwd,
    sessionId: "sess-1",
    policy: structuredClone(DEFAULT_POLICY) as Policy,
    paths: nozyPaths(loadEnv(temp.home)),
    autoApprove: false,
    planMode: false,
    sessionAllows: new Set(),
    hooks: {},
    readCache: new Map(),
    approve: async () => "allow",
    emitNotice: () => {},
    ...overrides,
  };
}

describe("tools", () => {
  test("write, read, edit, read cache, grep, glob", async () => {
    const registry = createToolRegistry();
    const ctx = makeCtx();
    const written = await runTool(registry, "write", { path: "src/a.ts", content: "const a = 1;\nconst b = 2;\n" }, ctx);
    expect(written.ok).toBe(true);
    expect(readFileSync(join(temp.cwd, "src/a.ts"), "utf8")).toContain("const a");

    const first = await runTool(registry, "read", { path: "src/a.ts" }, ctx);
    expect(first.output).toContain("   1 const a = 1;");
    const second = await runTool(registry, "read", { path: "src/a.ts" }, ctx);
    expect(second.output).toContain("unchanged");

    const range = await runTool(registry, "read", { path: "src/a.ts", offset: 2, limit: 1 }, ctx);
    expect(range.output).toContain("   2 const b = 2;");
    expect(range.output).not.toContain("const a");

    const edited = await runTool(registry, "edit", { path: "src/a.ts", oldText: "const a = 1;", newText: "const a = 10;" }, ctx);
    expect(edited.ok).toBe(true);
    const after = await runTool(registry, "read", { path: "src/a.ts" }, ctx);
    expect(after.output).toContain("const a = 10;");

    const dup = await runTool(registry, "edit", { path: "src/a.ts", oldText: "onst", newText: "x" }, ctx);
    expect(dup.ok).toBe(false);
    expect(dup.output).toContain("occurs 2 times");
    const missing = await runTool(registry, "edit", { path: "src/a.ts", oldText: "nope", newText: "x" }, ctx);
    expect(missing.ok).toBe(false);

    const grep = await runTool(registry, "grep", { pattern: "const [ab]", include: "*.ts" }, ctx);
    expect(grep.output).toContain("src/a.ts:1:1:");
    const noMatch = await runTool(registry, "grep", { pattern: "zzz" }, ctx);
    expect(noMatch.output).toContain("No matches");
    const glob = await runTool(registry, "glob", { pattern: "**/*.ts" }, ctx);
    expect(glob.output).toContain("src/a.ts");
  });

  test("bad args and path escapes return tool errors", async () => {
    const registry = createToolRegistry();
    const ctx = makeCtx();
    const bad = await runTool(registry, "read", {}, ctx);
    expect(bad.ok).toBe(false);
    expect(bad.output).toContain("ERROR:");
    const escape = await runTool(registry, "read", { path: "../outside.txt" }, ctx);
    expect(escape.ok).toBe(false);
    expect(escape.output).toContain("outside the workspace");
    const unknown = await runTool(registry, "nope", {}, ctx);
    expect(unknown.output).toContain("Unknown tool");
  });

  test("binary files are skipped", async () => {
    writeFileSync(join(temp.cwd, "bin.dat"), new Uint8Array([1, 0, 2, 0]));
    const result = await runTool(createToolRegistry(), "read", { path: "bin.dat" }, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toContain("Binary");
  });

  test("bash returns exit code and run time, and fails on non-zero", async () => {
    const ok = await runTool(createToolRegistry(), "bash", { command: "echo hello-nozy" }, makeCtx());
    expect(ok.ok).toBe(true);
    expect(ok.output).toContain("hello-nozy");
    expect(ok.output).toContain("Exit code 0");
    const fail = await runTool(createToolRegistry(), "bash", { command: "exit 3" }, makeCtx());
    expect(fail.ok).toBe(false);
    expect(fail.output).toContain("Exit code 3");
  });
});

describe("policy and approval", () => {
  const registry = createToolRegistry();
  const def = (name: string) => registry[name]!;

  test("allow pattern only counts for a simple command", () => {
    expect(isSimpleShellCommand("git status --short")).toBe(true);
    expect(isSimpleShellCommand("git status && rm -rf /")).toBe(false);
    expect(isSimpleShellCommand("git status $(evil)")).toBe(false);
    expect(isSimpleShellCommand("git status; echo x")).toBe(false);
    const ctx = makeCtx();
    expect(decideTool(def("bash"), { command: "git status" }, ctx)).toBe("allow");
    expect(decideTool(def("bash"), { command: "git status && echo hi" }, ctx)).toBe("ask");
    expect(decideTool(def("bash"), { command: "git diff --stat" }, ctx)).toBe("allow");
  });

  test("deny variants are caught case-insensitively and win over --yes", () => {
    const ctx = makeCtx({ autoApprove: true });
    for (const command of ["rm -rf build", "rm -fr build", "rm -r -f build", "RM -RF build", "rm -Rf build", "git push origin main", "sudo ls", "shutdown /s"]) {
      expect(decideTool(def("bash"), { command }, ctx)).toBe("deny");
    }
    expect(decideTool(def("bash"), { command: "rm note.txt" }, ctx)).toBe("allow"); // autoApprove, not denied
  });

  test("plan mode denies risky tools; ask becomes deny in headless without --yes", async () => {
    const ctx = makeCtx({ planMode: true, autoApprove: true });
    expect(decideTool(def("write"), { path: "a", content: "x" }, ctx)).toBe("deny");
    expect(decideTool(def("read"), { path: "a" }, ctx)).toBe("allow");
    const result = await runTool(registry, "write", { path: "a.txt", content: "x" }, ctx);
    expect(result.ok).toBe(false);
    expect(result.blocked).toBe(true);
  });

  test("approval: allow once, session allow, and deny", async () => {
    const answers: Array<"allow" | "session" | "deny"> = ["session", "deny"];
    let calls = 0;
    const ctx = makeCtx({ approve: async () => answers[calls++] ?? "deny" });
    const first = await runTool(registry, "write", { path: "one.txt", content: "1" }, ctx);
    expect(first.ok).toBe(true);
    const second = await runTool(registry, "write", { path: "two.txt", content: "2" }, ctx);
    expect(second.ok).toBe(true);
    expect(calls).toBe(1);
    const third = await runTool(registry, "bash", { command: "echo hi" }, ctx);
    expect(third.blocked).toBe(true);
    expect(calls).toBe(2);
  });
});

describe("hooks", () => {
  test("project hooks are ignored until the project is trusted", () => {
    mkdirSync(join(temp.cwd, ".nozy"), { recursive: true });
    writeFileSync(join(temp.cwd, ".nozy", "hooks.json"), JSON.stringify({ hooks: { before_tool: ["echo hi"] } }));
    expect(Object.keys(loadHooks(temp.cwd, join(temp.home, ".nozy"), false))).toEqual([]);
    expect(loadHooks(temp.cwd, join(temp.home, ".nozy"), true).before_tool?.length).toBe(1);
  });

  test("hook file shape: object or string entries", () => {
    const set = parseHookFile({ hooks: { before_tool: ["cmd one", { command: "cmd two", timeoutMs: 500 }] } });
    expect(set.before_tool).toEqual([{ command: "cmd one" }, { command: "cmd two", timeoutMs: 500 }]);
    expect(parseHookFile({ bad: true })).toEqual({});
  });

  test("before_tool exit 2 blocks with stderr reason; other exits only warn", async () => {
    const ctx = makeCtx({ hooks: { before_tool: [{ command: "exit 2" }] } });
    const blocked = await runTool(createToolRegistry(), "read", { path: "x" }, ctx);
    expect(blocked.blocked).toBe(true);
    expect(blocked.output).toContain("Blocked by before_tool hook");

    const notices: string[] = [];
    const ctx2 = makeCtx({ hooks: { before_tool: [{ command: "exit 3" }] }, emitNotice: (m) => notices.push(m) });
    writeFileSync(join(temp.cwd, "ok.txt"), "hello");
    const allowed = await runTool(createToolRegistry(), "read", { path: "ok.txt" }, ctx2);
    expect(allowed.ok).toBe(true);
    expect(notices.length).toBe(1);
  });

  test("after_tool stdout is appended to the tool result", async () => {
    writeFileSync(join(temp.cwd, "ok.txt"), "hello");
    const ctx = makeCtx({ hooks: { after_tool: [{ command: "echo lint-ok" }] } });
    const result = await runTool(createToolRegistry(), "read", { path: "ok.txt" }, ctx);
    expect(result.output).toContain("hello");
    expect(result.output).toContain("[after_tool hook]");
    expect(result.output).toContain("lint-ok");
  });

  test("prompt expansion", () => {
    expect(expandPrompt("Review $ARGUMENTS in $1", "src/a.ts now")).toBe("Review src/a.ts now in src/a.ts");
    expect(expandPrompt("Do a review.", "extra")).toBe("Do a review.\n\nUser input: extra");
    const prompts = new Map([["review", "Review $ARGUMENTS"]]);
    expect(expandPromptCommand("/review src/a.ts", prompts)).toBe("Review src/a.ts");
    expect(expandPromptCommand("/help", prompts)).toBeUndefined();
    expect(expandPromptCommand("plain text", prompts)).toBeUndefined();
  });
});

describe("sessions", () => {
  test("create, append, list, load, rebuild", () => {
    const paths = nozyPathsFor(temp.home);
    const meta = createSession(paths, temp.cwd, "gpt-6.3-astra", "openai");
    expect(meta.id).toMatch(/^\d{8}-\d{6}-[0-9a-f]{8}$/);
    appendEvent(paths, temp.cwd, meta.id, { type: "user", content: "hello there" });
    appendEvent(paths, temp.cwd, meta.id, {
      type: "assistant",
      content: "reading",
      toolCalls: [{ id: "c1", name: "read", arguments: "{}" }],
      reasoning: [{ kind: "gemini", parts: [{ functionCall: { name: "read" }, thoughtSignature: "SIG" }] }],
    });
    appendEvent(paths, temp.cwd, meta.id, { type: "tool_result", toolCallId: "c1", toolName: "read", content: "body" });
    appendEvent(paths, temp.cwd, meta.id, { type: "compaction", summary: "short" });
    appendEvent(paths, temp.cwd, meta.id, { type: "user", content: "next" });

    const listed = listSessions(paths, temp.cwd);
    expect(listed.length).toBe(1);
    const loaded = loadSession(paths, temp.cwd, meta.id.slice(0, 12));
    const messages = rebuildMessages(loaded.events);
    expect(messages[0]).toEqual({ role: "user", content: "Conversation summary (compacted):\nshort" });
    expect(messages[1]).toEqual({ role: "user", content: "next" });

    appWithReasoning();
  });

  function appWithReasoning(): void {
    const paths = nozyPathsFor(temp.home);
    const meta = createSession(paths, temp.cwd, "m", "gemini");
    const reasoning = [{ kind: "gemini", parts: [{ functionCall: { name: "read" }, thoughtSignature: "SIG" }] }];
    appendEvent(paths, temp.cwd, meta.id, { type: "assistant", content: "", toolCalls: [{ id: "g1", name: "read", arguments: "{}" }], reasoning });
    const messages = rebuildMessages(loadSession(paths, temp.cwd, meta.id).events);
    expect(messages[0]?.role === "assistant" && messages[0].reasoning).toEqual(reasoning as any);
  }

  test("trust ignores project policy and models until trusted", () => {
    mkdirSync(join(temp.cwd, ".nozy"), { recursive: true });
    writeFileSync(join(temp.cwd, ".nozy", "policy.json"), JSON.stringify({ tools: { bash: "allow" }, bash: { allow: [], deny: [] } }));
    expect(loadPolicy(temp.cwd, false).tools.bash).toBe("ask");
    expect(loadPolicy(temp.cwd, true).tools.bash).toBe("allow");
    const paths = nozyPathsFor(temp.home);
    trustProject(temp.cwd, paths);
    expect(existsSync(join(paths.nozyDir, "trust.json"))).toBe(true);
  });
});

describe("agent loop and runtime", () => {
  test("runs a tool step, feeds the result back, and saves the session", async () => {
    writeFileSync(join(temp.cwd, "note.txt"), "file-body");
    const queue: Array<() => Response> = [
      () => responsesStream({ call: { id: "call_1", name: "read", args: '{"path":"note.txt"}' }, reasoning: { id: "rs_1", encrypted: "ENC-1" } }),
      () => responsesStream({ text: "The file says file-body." }),
    ];
    respond = () => (queue.shift() ?? (() => new Response("empty", { status: 500 })))();
    const runtime = runtimeFor();
    const events: AgentEvent[] = [];
    const result = await runtime.turn("read note.txt", (e) => events.push(e));
    expect(result.stopReason).toBe("stop");
    expect(result.text).toBe("The file says file-body.");
    expect(result.toolCalls).toBe(1);
    expect(result.blocked).toBe(false);
    expect(events.some((e) => e.type === "tool_start" && e.call.name === "read")).toBe(true);
    expect(events.some((e) => e.type === "tool_end" && e.ok)).toBe(true);

    expect(requests.length).toBe(2);
    expect(requests[0].body.model).toBe("gpt-6.3-astra");
    const secondInput = requests[1].body.input;
    expect(secondInput.some((i: any) => i.type === "reasoning" && i.encrypted_content === "ENC-1")).toBe(true);
    expect(secondInput.some((i: any) => i.type === "function_call_output" && String(i.output).includes("file-body"))).toBe(true);

    const lines = readFileSync(join(nozyPathsFor(temp.home).sessionsDir, runtime.session.projectKey, `${runtime.session.id}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const types = lines.map((l) => l.type);
    expect(types).toContain("session");
    expect(types).toContain("user");
    expect(types).toContain("assistant");
    expect(types).toContain("tool_result");
    expect(types).toContain("turn_end");
    const assistant = lines.find((l) => l.type === "assistant");
    expect(assistant.reasoning[0].items[0].encrypted_content).toBe("ENC-1");

    // Resume rebuilds the same messages, reasoning included.
    const resumed = runtimeFor({ resumeId: runtime.session.id });
    expect(resumed.messages.length).toBe(runtime.messages.length);
    expect(resumed.messages.some((m) => m.role === "assistant" && m.reasoning?.[0]?.kind === "openai-responses")).toBe(true);
  });

  test("loop guard stops after 3 identical calls with exit code 4", async () => {
    writeFileSync(join(temp.cwd, "a.txt"), "x");
    respond = () => responsesStream({ call: { id: "c", name: "read", args: '{"path":"a.txt"}' } });
    const runtime = runtimeFor();
    const events: AgentEvent[] = [];
    const result = await runtime.turn("loop", (e) => events.push(e));
    expect(result.stopReason).toBe("loop_guard");
    expect(requests.length).toBe(3);
    expect(events.some((e) => e.type === "notice" && e.message.includes("Loop guard"))).toBe(true);
  });

  test("step limit returns step_limit and exit code 3; max_tokens is reported as cut", async () => {
    writeFileSync(join(temp.cwd, "a.txt"), "x");
    let n = 0;
    respond = () => responsesStream({ call: { id: `c${n++}`, name: "read", args: '{"path":"a.txt"}' } });
    const runtime = runtimeFor({ maxSteps: 2 });
    const limited = await runtime.turn("go", () => {});
    expect(limited.stopReason).toBe("step_limit");

    respond = () => responsesStream({ text: "cut", incomplete: true });
    const cut = await runtimeFor({}).turn("go", () => {});
    expect(cut.stopReason).toBe("max_tokens");
  });

  test("plan mode offers only safe tools and blocks writes", async () => {
    let seenTools: string[] = [];
    respond = () => {
      return responsesStream({ text: "plan" });
    };
    const runtime = runtimeFor({ planMode: true, autoApprove: true });
    await runtime.turn("make a plan", () => {});
    seenTools = (requests[0].body.tools ?? []).map((t: any) => t.name);
    expect(seenTools.sort()).toEqual(["glob", "grep", "read"]);
    expect(runtime.buildSystem()).toContain("Plan mode is on");
  });

  test("compaction clears the read cache and merges the summary", async () => {
    writeFileSync(join(temp.cwd, "a.txt"), "alpha\nbeta");
    const queue: Array<() => Response> = [
      () => responsesStream({ call: { id: "c1", name: "read", args: '{"path":"a.txt"}' } }),
      () => responsesStream({ text: "first answer" }),
      () => responsesStream({ text: "summary text" }),
    ];
    respond = () => (queue.shift() ?? (() => new Response("x", { status: 500 })))();
    const runtime = runtimeFor({ autoApprove: true });
    await runtime.turn("read it", () => {});
    expect(runtime.ctx.readCache.size).toBe(1);
    const compacted = await runtime.compactNow(undefined);
    expect(compacted.beforeTokens).toBeGreaterThan(0);
    expect(runtime.ctx.readCache.size).toBe(0);
    expect(runtime.messages[0]?.role).toBe("user");
    expect(runtime.messages[0]?.content).toContain("summary text");

    respond = () => responsesStream({ call: { id: "c2", name: "read", args: '{"path":"a.txt"}' } });
    const again = await runTool(runtime.registry, "read", { path: "a.txt" }, runtime.ctx);
    expect(again.output).toContain("alpha");
  });

  test("system prompt: context files, shell note, never commit", () => {
    writeFileSync(join(temp.cwd, "AGENTS.md"), "agents rules");
    writeFileSync(join(temp.cwd, "CLAUDE.md"), "claude rules");
    mkdirSync(join(temp.cwd, ".nozy"), { recursive: true });
    writeFileSync(join(temp.cwd, ".nozy", "INSTRUCTIONS.md"), "project rules");
    const prompt = buildSystemPrompt(temp.cwd, [], false, "win32");
    expect(prompt).toContain("AGENTS.md\nagents rules");
    expect(prompt).not.toContain("claude rules");
    expect(prompt).toContain(".nozy/INSTRUCTIONS.md\nproject rules");
    expect(prompt).toContain("Never commit or push unless the user asks");
    expect(prompt).toContain("cmd.exe");
    expect(shellNote("linux")).toContain("/bin/bash");
  });

  test("headless: json, jsonl, text output and exit codes", async () => {
    respond = () => responsesStream({ text: "hi there" });
    const runtime = runtimeFor();
    let out = "";
    let err = "";
    const code = await runHeadless(runtime, "hello", "json", undefined, { write: (t) => (out += t), writeError: (t) => (err += t) });
    expect(code).toBe(0);
    const parsed = JSON.parse(out);
    expect(parsed.ok).toBe(true);
    expect(parsed.text).toBe("hi there");
    expect(parsed.model).toBe("gpt-6.3-astra");
    expect(parsed.sessionId).toBe(runtime.session.id);
    expect(parsed.exitCode).toBe(0);

    out = "";
    const runtime2 = runtimeFor();
    const code2 = await runHeadless(runtime2, "hello", "jsonl", undefined, { write: (t) => (out += t), writeError: () => {} });
    expect(code2).toBe(0);
    const events = out.trim().split("\n").map((l) => JSON.parse(l));
    expect(events.map((e) => e.type)).toContain("text_delta");
    expect(events[events.length - 1].type).toBe("done");

    // step limit -> 3, loop guard -> 4, blocked write without --yes -> 5, provider error -> 1
    respond = () => responsesStream({ call: { id: "c", name: "read", args: '{"path":"missing.txt"}' } });
    const limited = await runHeadless(runtimeFor({ maxSteps: 2 }), "go", "json", undefined, { write: () => {}, writeError: () => {} });
    expect(limited).toBe(3);

    respond = () => responsesStream({ call: { id: "c", name: "read", args: '{"path":"missing.txt"}' } });
    const guarded = await runHeadless(runtimeFor(), "go", "json", undefined, { write: () => {}, writeError: () => {} });
    expect(guarded).toBe(4);

    let writeStep = 0;
    respond = () => (writeStep++ === 0 ? responsesStream({ call: { id: "w1", name: "write", args: '{"path":"blocked.txt","content":"x"}' } }) : responsesStream({ text: "I could not write the file." }));
    const blocked = await runHeadless(runtimeFor(), "write", "json", undefined, { write: () => {}, writeError: () => {} });
    expect(blocked).toBe(5);
    expect(existsSync(join(temp.cwd, "blocked.txt"))).toBe(false);
    expect(err).toBe("");
  });
});

describe("openai-compatible provider", () => {
  test("uses env base URL and an ad-hoc model through /chat/completions", async () => {
    chatRespond = () =>
      sseResponse([
        dataEvent(JSON.stringify({ choices: [{ delta: { content: "hi from compatible" }, finish_reason: "stop" }] })),
        dataEvent("[DONE]"),
      ]);
    const env = loadEnv(temp.home, { OPENAI_COMPATIBLE_BASE_URL: baseUrl, OPENAI_COMPATIBLE_API_KEY: "ck" });
    const runtime = new AgentRuntime({ cwd: temp.cwd, env, providerName: "openai-compatible", modelSpec: "vendor/custom-model" });
    expect(runtime.resolved.provider.kind).toBe("openai-chat");
    expect(runtime.resolved.model).toEqual({ id: "vendor/custom-model", contextWindow: 128_000 });
    const result = await runtime.turn("hello", () => {});
    expect(result.text).toBe("hi from compatible");
    const req = requests.find((r) => r.path === "/chat/completions");
    expect(req.body.model).toBe("vendor/custom-model");
    expect(Array.isArray(req.body.tools)).toBe(true);
  });

  test("models.json can set base URL and model without kind; missing base URL is a clear error", () => {
    const paths = nozyPathsFor(temp.home);
    saveCompatibleModel(baseUrl, "saved-model", paths);
    const resolved = resolveModel({ cwd: temp.cwd, env: loadEnv(temp.home, { OPENAI_COMPATIBLE_API_KEY: "ck" }), paths, providerName: "openai-compatible" });
    expect(resolved.provider.kind).toBe("openai-chat");
    expect(resolved.provider.baseUrl).toBe(baseUrl);
    expect(resolved.model.id).toBe("saved-model");
    expect(resolved.apiKey).toBe("ck");

    const bare = makeTempProject();
    try {
      expect(() => resolveModel({ cwd: bare.cwd, env: loadEnv(bare.home), providerName: "openai-compatible", modelSpec: "x" })).toThrow("has no base URL");
    } finally {
      bare.cleanup();
    }
  });
});

describe("cli subprocess", () => {
  test("unknown flag exits 2; -p with fake server returns json and exits 0; --help and --version work", async () => {
    const env = { ...loadEnv(temp.home), PATH: process.env.PATH ?? "" };
    const run = async (args: string[]) => {
      const proc = Bun.spawn(["bun", "src/cli.ts", ...args], { cwd: process.cwd(), env, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      return { stdout, stderr, code };
    };

    const bad = await run(["--nope"]);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("Unknown flag");
    expect(bad.stderr).toContain("Next step:");

    const help = await run(["--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("nozy 0.1.0");
    expect(help.stdout).toContain("--trust");

    const version = await run(["--version"]);
    expect(version.stdout.trim()).toBe("nozy 0.1.0");

    respond = () => responsesStream({ text: "from fake provider" });
    const ok = await run(["-p", "say hi", "--format", "json", "--cwd", temp.cwd]);
    expect(ok.code).toBe(0);
    const json = JSON.parse(ok.stdout);
    expect(json.text).toBe("from fake provider");
    expect(json.ok).toBe(true);

    const missing = await run(["-p", "hi"]);
    void missing;
    const noPrompt = await run(["-p", "--format", "json"]);
    expect(noPrompt.code).toBe(2);
  });
});
