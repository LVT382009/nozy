import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface TempProject {
  root: string;
  home: string;
  cwd: string;
  cleanup(): void;
}

/** Temp workspace + temp NOZY_HOME. Clean up in afterEach/afterAll. */
export function makeTempProject(): TempProject {
  const root = mkdtempSync(join(tmpdir(), "nozy-test-"));
  const home = join(root, "home");
  const cwd = join(root, "work");
  mkdirSync(home, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  return {
    root,
    home,
    cwd,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export function nozyPathsFor(home: string) {
  const dir = join(home, ".nozy");
  return {
    home: dir,
    nozyDir: dir,
    configFile: join(dir, "config.json"),
    modelsFile: join(dir, "models.json"),
    sessionsDir: join(dir, "sessions"),
    toolOutputDir: join(dir, "tool-output"),
  };
}

export function writeModelsOverride(home: string, baseUrl: string): void {
  mkdirSync(join(home, ".nozy"), { recursive: true });
  writeFileSync(
    join(home, ".nozy", "models.json"),
    JSON.stringify({ providers: { openai: { baseUrl } } }),
    "utf8",
  );
}

export function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) controller.enqueue(encoder.encode(event));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

export function dataEvent(text: string): string {
  return `data: ${text}\n\n`;
}

export function loadEnv(home: string, extra: Record<string, string> = {}): Record<string, string | undefined> {
  return {
    ...process.env,
    NOZY_HOME: join(home, ".nozy"),
    OPENAI_API_KEY: "test-key",
    ANTHROPIC_API_KEY: "test-key",
    GEMINI_API_KEY: "test-key",
    NOZY_RETRY_DELAY_MS: "1",
    ...extra,
  };
}

/** Scripted OpenAI Responses stream: text and/or a function call. */
export function responsesStream(opts: { text?: string; call?: { id: string; name: string; args: string }; reasoning?: { id: string; encrypted: string }; incomplete?: boolean }): Response {
  const events: string[] = [];
  const enc = new TextEncoder();
  const push = (obj: unknown): void => {
    events.push(dataEvent(JSON.stringify(obj)));
  };
  if (opts.reasoning) {
    push({ type: "response.output_item.added", output_index: 0, item: { type: "reasoning", id: opts.reasoning.id, encrypted_content: "partial" } });
    push({ type: "response.output_item.done", output_index: 0, item: { type: "reasoning", id: opts.reasoning.id, encrypted_content: opts.reasoning.encrypted, summary: [] } });
  }
  const textIndex = opts.reasoning ? 1 : 0;
  if (opts.text) {
    push({ type: "response.output_text.delta", delta: opts.text.slice(0, 3) });
    push({ type: "response.output_text.delta", delta: opts.text.slice(3) });
  }
  if (opts.call) {
    const idx = textIndex + 1;
    push({ type: "response.output_item.added", output_index: idx, item: { type: "function_call", id: `fc_${opts.call.id}`, call_id: opts.call.id, name: opts.call.name, arguments: "" } });
    push({ type: "response.function_call_arguments.delta", output_index: idx, item_id: `fc_${opts.call.id}`, delta: opts.call.args.slice(0, 4) });
    push({ type: "response.function_call_arguments.delta", output_index: idx, item_id: `fc_${opts.call.id}`, delta: opts.call.args.slice(4) });
    push({ type: "response.output_item.done", output_index: idx, item: { type: "function_call", id: `fc_${opts.call.id}`, call_id: opts.call.id, name: opts.call.name, arguments: opts.call.args } });
  }
  push({
    type: opts.incomplete ? "response.incomplete" : "response.completed",
    response: {
      status: opts.incomplete ? "incomplete" : "completed",
      ...(opts.incomplete ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  });
  events.push(dataEvent("[DONE]"));
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of [events.join("")]) controller.enqueue(enc.encode(event));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}
