import { describe, expect, test } from "bun:test";
import { renderMarkdown, spansToText } from "../src/tui/markdown.ts";
import { Composer } from "../src/tui/input.ts";
import { KeyParser } from "../src/tui/terminal.ts";
import { Screen } from "../src/tui/screen.ts";
import { theme } from "../src/tui/theme.ts";
import { displayWidth } from "../src/tui/text.ts";
import { drawFrame } from "../src/tui/views.ts";
import { createInitialState, type AppState } from "../src/tui/state.ts";

function frame(state: AppState, width = 80, height = 24): { screen: Screen; text: string; rows: string[] } {
  const screen = new Screen(width, height, { palette: theme.palette, mode: "mono", syncOutput: false });
  drawFrame(screen, state);
  const rows = screen.snapshot();
  return { screen, rows, text: rows.join("\n") };
}

function baseState(overrides: Partial<AppState> = {}): AppState {
  const state = createInitialState({ cwd: "D:/Noxem", provider: "openai", model: "gpt-6.3-astra", sessionId: "20261222-101010-7f2a9c1b", git: { branch: "main", dirty: true }, tokensUsed: 12_400, contextWindow: 200_000 });
  return { ...state, ...overrides };
}

describe("markdown", () => {
  test("renders headings, emphasis, code, lists, quotes, links, rules within width", () => {
    const src = [
      "# Title",
      "",
      "Some **bold** and *italic* and `code` with [link](https://example.com).",
      "",
      "```ts",
      "const longLine = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';",
      "```",
      "",
      "- first item",
      "1. numbered item",
      "> quoted text",
      "",
      "---",
    ].join("\n");
    const lines = renderMarkdown(src, 30);
    const texts = lines.map((line) => spansToText(line.spans));
    for (const line of texts) expect(displayWidth(line)).toBeLessThanOrEqual(30);
    expect(texts[0]).toBe("Title");
    expect(texts.some((t) => t.includes("bold"))).toBe(true);
    expect(texts.some((t) => t.includes("code"))).toBe(true);
    expect(texts.some((t) => t.includes("(https://example.com)"))).toBe(true);
    expect(lines.some((l) => l.spans.some((s) => s.style.bg === "panelAlt"))).toBe(true);
    expect(texts.some((t) => t.startsWith("• "))).toBe(true);
    expect(texts.some((t) => t.startsWith("1. "))).toBe(true);
    expect(texts.some((t) => t.startsWith("│ "))).toBe(true);
    expect(texts.some((t) => t.startsWith("─"))).toBe(true);
    // Inline code color is the dark amber on the highlight fill.
    const codeSpan = lines.flatMap((l) => l.spans).find((s) => s.text === "code");
    expect(codeSpan?.style).toMatchObject({ fg: "tool", bg: "highlight" });
  });

  test("long CJK text wraps without overflow and unknown syntax stays plain", () => {
    const lines = renderMarkdown("花园花园花园花园花园 <div>raw</div>", 8);
    for (const line of lines) expect(displayWidth(spansToText(line.spans))).toBeLessThanOrEqual(8);
    expect(lines.map((l) => spansToText(l.spans)).join("")).toContain("<div>raw</div>");
  });
});

describe("composer", () => {
  test("editing, word delete, kill line, paste and multi-line", () => {
    const c = new Composer();
    c.insert("hello world");
    c.backspace();
    expect(c.text).toBe("hello worl");
    c.deleteWordBackward();
    expect(c.text).toBe("hello ");
    c.insert("nozy");
    c.moveHome();
    c.killToEnd();
    expect(c.text).toBe("");
    c.insert("line one");
    c.insert("\n");
    c.insert("line two");
    expect(c.layout(40).totalLines).toBe(2);
    c.cursor = 0;
    c.moveDown();
    expect(c.cursor).toBe("line one\n".length);
    c.moveRight();
    c.moveRight();
    c.killToStart();
    expect(c.text).toBe("line one\nne two");
    c.clear();
    c.insert("a\nb\nc");
    c.moveUp();
    expect(c.cursor).toBe(3); // end of line "b"
    c.moveUp();
    expect(c.cursor).toBe(1); // end of line "a"
    c.moveDown();
    c.moveDown();
    expect(c.cursor).toBe(5);
    c.insert("!"); // at the end of the last line
    expect(c.text).toBe("a\nb\nc!");
  });

  test("layout wraps and tracks the caret on wrapped lines", () => {
    const c = new Composer();
    c.insert("abcde fghij");
    const layout = c.layout(5);
    expect(layout.totalLines).toBe(3);
    expect(layout.lines.map((l) => l.text)).toEqual(["abcde", " fghi", "j"]);
    expect(layout.cursorRow).toBe(2);
    expect(layout.cursorCol).toBe(1);
  });

  test("history restores the draft", () => {
    const c = new Composer();
    c.pushHistory("first");
    c.pushHistory("second");
    c.insert("draft");
    c.historyPrev();
    expect(c.text).toBe("second");
    c.historyPrev();
    expect(c.text).toBe("first");
    c.historyPrev();
    expect(c.text).toBe("first");
    c.historyNext();
    expect(c.text).toBe("second");
    c.historyNext();
    expect(c.text).toBe("draft");
  });
});

describe("key parser", () => {
  test("parses arrows, paging, tab, paste, and control keys", () => {
    const p = new KeyParser();
    const keys = p.feed("\x1b[A\x1b[B\x1b[C\x1b[D\x1b[H\x1b[F\x1b[Z\x1b[3~\x1b[5~\x1b[6~\t\r\n\x7f\x03\x0f");
    expect(keys.map((k) => k.name)).toEqual(["up", "down", "right", "left", "home", "end", "shift-tab", "delete", "pageup", "pagedown", "tab", "enter", "newline", "backspace", "ctrl-c", "ctrl-o"]);
  });

  test("handles split escape sequences and bracketed paste", () => {
    const p = new KeyParser();
    expect(p.feed("\x1b[")).toEqual([]);
    expect(p.feed("5~")).toEqual([{ name: "pageup" }]);
    expect(p.feed("\x1b[200~line1\nline2")).toEqual([]);
    expect(p.feed("\x1b[201~x")).toEqual([{ name: "paste", text: "line1\nline2" }, { name: "char", text: "x" }]);
    expect(p.feed("花")).toEqual([{ name: "char", text: "花" }]);
    expect(p.feed("\x1b[999z")).toEqual([{ name: "unknown" }]);
    expect(p.feed("\x1b")).toEqual([{ name: "escape" }]);
  });
});

describe("views", () => {
  test("welcome frame at 80x24 and larger sizes", () => {
    const state = baseState();
    const { rows, text, screen } = frame(state);
    expect(rows).toHaveLength(24);
    for (const row of rows) expect(displayWidth(row)).toBeLessThanOrEqual(80);
    expect(text).toContain("◆ NOZY");
    expect(text).toContain("Welcome to Nozy");
    expect(text).toContain("openai / gpt-6.3-astra");
    expect(text).toContain("Ask Nozy to build, fix, or explain");
    expect(text).toContain("ctx");
    expect(text).toContain("main*");
    expect(text).toContain("session 7f2a9c1b");
    expect(text).toContain("idle");
    const layout = drawFrame(screen, state);
    expect(layout.showCursor).toBe(true);
    expect(layout.caretY).toBeGreaterThan(10);

    for (const [w, h] of [
      [100, 30],
      [130, 40],
    ] as const) {
      const big = frame(baseState(), w, h);
      expect(big.rows).toHaveLength(h);
      for (const row of big.rows) expect(displayWidth(row)).toBeLessThanOrEqual(w);
    }
  });

  test("transcript: user, streaming assistant, tools, expanded output, errors, compaction", () => {
    const state = baseState({
      blocks: [
        { kind: "user", text: "add a retry to the fetch helper" },
        { kind: "assistant", text: "I will **read** the provider file first." },
        { kind: "tool", id: "t1", name: "read", args: '{"path":"src/providers/openai.ts"}', status: "done", output: "   1 import x\n   2 export y", durationMs: 4 },
        { kind: "tool", id: "t2", name: "bash", args: '{"command":"bun test"}', status: "running", output: "" },
        { kind: "tool", id: "t3", name: "edit", args: '{"path":"a.ts"}', status: "error", output: "ERROR: oldText not found" },
        { kind: "tool", id: "t4", name: "write", args: '{"path":"b.ts"}', status: "blocked", output: "ERROR: denied" },
        { kind: "compaction", before: 18_200, after: 3100 },
        { kind: "error", text: "Provider returned 401: bad key\nNext step: Check the API key." },
      ],
    });
    const { text, rows } = frame(state, 80, 48);
    for (const row of rows) expect(displayWidth(row)).toBeLessThanOrEqual(80);
    expect(text).toContain("YOU");
    expect(text).toContain("NOZY");
    expect(text).toContain("src/providers/openai.ts");
    expect(text).toContain("done  4ms");
    expect(text).toContain("running");
    expect(text).toContain("failed");
    expect(text).toContain("blocked");
    expect(text).toContain("Ctrl+O to open output");
    expect(text).toContain("context compacted · 18.2k → 3.1k tokens");
    expect(text).toContain("ERROR");

    const expanded = frame({ ...state, expandAll: true }, 80, 48);
    expect(expanded.text).toContain("import x");
    expect(expanded.text).toContain("oldText not found");
  });

  test("streaming assistant shows a caret and the state word", () => {
    const state = baseState({
      blocks: [
        { kind: "user", text: "hi" },
        { kind: "assistant", text: "Partial answer", streaming: true },
      ],
    });
    state.status.state = "thinking";
    const { text } = frame(state);
    expect(text).toContain("Partial answer▌");
    expect(text).toContain("thinking");
  });

  test("approval card draws above the composer and hides the caret", () => {
    const state = baseState({ blocks: [{ kind: "user", text: "run tests" }], approval: { tool: "bash", args: { command: "bun test" } } });
    state.status.state = "waiting";
    const { text, screen, rows } = frame(state);
    for (const row of rows) expect(displayWidth(row)).toBeLessThanOrEqual(80);
    expect(text).toContain("Allow bash?");
    expect(text).toContain("bun test");
    expect(text).toContain("y allow once · n deny · a allow this tool for this session");
    expect(text).toContain("waiting");
    expect(drawFrame(screen, state).showCursor).toBe(false);
  });

  test("overlays: help, model picker, resume, prompts, trust, provider, clear confirm, small terminal", () => {
    const help = frame(baseState({ overlay: { kind: "help" } }));
    expect(help.text).toContain("Nozy help");
    expect(help.text).toContain("/compact [focus]");
    expect(help.text).toContain("Esc or Enter to close");

    const model = baseState({ overlay: { kind: "model", index: 1 } });
    model.overlayItems.models = [
      { provider: "openai", model: "gpt-6.3-astra", contextWindow: 200_000 },
      { provider: "anthropic", model: "claude-sonnet-5-5", contextWindow: 200_000 },
    ];
    const modelFrame = frame(model);
    expect(modelFrame.text).toContain("Choose a model");
    expect(modelFrame.text).toContain("› anthropic/claude-sonnet-5-5");
    expect(modelFrame.text).toContain("✓");

    const resume = baseState({ overlay: { kind: "resume", index: 0 } });
    resume.overlayItems.sessions = [
      { id: "20261222-101010-7f2a9c1b", createdAt: "2026-12-22T10:10:10.000Z", updatedAt: "2026-12-22T10:10:10.000Z", cwd: ".", projectKey: "k", model: "m", version: "0.1.0", title: "fix the tests" },
    ];
    const resumeFrame = frame(resume);
    expect(resumeFrame.text).toContain("Resume a session");
    expect(resumeFrame.text).toContain("fix the tests");

    const prompts = baseState({ overlay: { kind: "prompts", index: 0 } });
    prompts.overlayItems.prompts = ["review", "test"];
    expect(frame(prompts).text).toContain("/review");

    expect(frame(baseState({ overlay: { kind: "trust" } })).text).toContain("Trust this project?");
    expect(frame(baseState({ overlay: { kind: "confirm-clear" } })).text).toContain("Start a new session?");

    const provider = baseState({ overlay: { kind: "provider", stage: "pick", providerIndex: 0, key: "", baseUrl: "", model: "" } });
    provider.overlayItems.providers = [
      { name: "openai", needsKey: true, hasKey: false, baseUrl: "https://api.openai.com/v1", model: "gpt-6.3-astra" },
      { name: "ollama", needsKey: false, hasKey: false, baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3-coder" },
      { name: "openai-compatible", needsKey: true, hasKey: false, baseUrl: "", model: "", setup: true },
    ];
    const pickFrame = frame(provider);
    expect(pickFrame.text).toContain("Welcome to Nozy — pick a provider");
    expect(pickFrame.text).toContain("openai-compatible  add base URL, model, key");

    provider.overlay = { kind: "provider", stage: "url", providerIndex: 2, key: "", baseUrl: "", model: "", error: "Enter a full URL" };
    const urlFrame = frame(provider);
    expect(urlFrame.text).toContain("Base URL");
    expect(urlFrame.text).toContain("https://example.com/v1");
    expect(urlFrame.text).toContain("Enter a full URL");

    provider.overlay = { kind: "provider", stage: "model", providerIndex: 2, key: "", baseUrl: "https://example.com/v1", model: "my-model" };
    const modelStage = frame(provider);
    expect(modelStage.text).toContain("Model");
    expect(modelStage.text).toContain("my-model");

    provider.overlay = { kind: "provider", stage: "key", providerIndex: 0, key: "sk-test", baseUrl: "", model: "", error: "Provider returned 401" };
    const keyFrame = frame(provider);
    expect(keyFrame.text).toContain("•••••••");
    expect(keyFrame.text).toContain("Provider returned 401");
    expect(keyFrame.text).not.toContain("sk-test");

    const tiny = frame(baseState(), 40, 10);
    expect(tiny.text).toContain("Terminal too small");
  });
});
