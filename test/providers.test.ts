import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createProvider, type Provider } from "../src/providers/index.ts";
import { parseSSE } from "../src/providers/sse.ts";
import { dataEvent, responsesStream, sseResponse, loadEnv } from "./helpers.ts";
import type { ProviderConfig } from "../src/config.ts";
import type { Message } from "../src/types.ts";
import { ProviderError } from "../src/errors.ts";

interface Captured {
  path: string;
  body: any;
  headers: Record<string, string>;
}

const captured: Captured[] = [];
let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let nextHandler: (req: Request, body: any, path: string) => Response | Promise<Response>;

beforeAll(() => {
  process.env.NOZY_RETRY_DELAY_MS = "1";
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const text = await req.text();
      let body: any = {};
      try {
        body = JSON.parse(text);
      } catch {
        body = {};
      }
      captured.push({ path: url.pathname + url.search, body, headers: Object.fromEntries(req.headers.entries()) });
      return nextHandler(req, body, url.pathname);
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server.stop(true);
});

function config(kind: ProviderConfig["kind"], path: string): ProviderConfig {
  return { name: kind, kind, baseUrl: `${baseUrl}${path}`, apiKeyEnv: "K", models: [{ id: "m", contextWindow: 1000 }] };
}

async function collect(provider: Provider, messages: Message[], extra: { tools?: any[] } = {}): Promise<{ response: Awaited<ReturnType<Provider["stream"]>>; deltas: string }> {
  let deltas = "";
  const response = await provider.stream(
    { model: "m", system: "sys", messages, tools: extra.tools ?? [], signal: AbortSignal.timeout(5000) },
    (e) => {
      deltas += e.text;
    },
  );
  return { response, deltas };
}

describe("SSE parser", () => {
  test("handles CRLF, comments, multi-line data, and split chunks", async () => {
    const encoder = new TextEncoder();
    const chunks = [": hi\r\n\r\ndata: a\r\ndata: b\r\n\r\n", "data: [DONE]"];
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(encoder.encode(ch));
        c.close();
      },
    });
    const out: string[] = [];
    for await (const message of parseSSE(stream)) out.push(message.data);
    expect(out).toEqual(["a\nb", "[DONE]"]);
  });
});

describe("OpenAI Responses provider", () => {
  test("streams text, collects function call, captures reasoning item from done event", async () => {
    captured.length = 0;
    nextHandler = () =>
      responsesStream({ text: "Hello world", call: { id: "call_1", name: "read", args: '{"path":"a.ts"}' }, reasoning: { id: "rs_1", encrypted: "FULL-ENC" } });
    const provider = createProvider(config("openai-responses", "/v1"), "secret");
    const { response, deltas } = await collect(provider, [{ role: "user", content: "hi" }], { tools: [{ name: "read", description: "d", parameters: { type: "object" } }] });

    expect(deltas).toBe("Hello world");
    expect(response.text).toBe("Hello world");
    expect(response.toolCalls).toEqual([{ id: "call_1", name: "read", arguments: '{"path":"a.ts"}' }]);
    expect(response.stopReason).toBe("tool_calls");
    expect(response.usage.inputTokens).toBe(10);
    const reasoning = response.reasoning?.[0];
    expect(reasoning?.kind).toBe("openai-responses");
    const items = reasoning?.kind === "openai-responses" ? (reasoning.items as any[]) : [];
    expect(items[0].encrypted_content).toBe("FULL-ENC");

    const sent = captured[0]!;
    expect(sent.path).toBe("/v1/responses");
    expect(sent.headers.authorization).toBe("Bearer secret");
    expect(sent.body.store).toBe(false);
    expect(sent.body.include).toEqual(["reasoning.encrypted_content"]);
    expect(sent.body.instructions).toBe("sys");
    expect(sent.body.tools[0]).toMatchObject({ type: "function", name: "read" });
  });

  test("sends reasoning item, function_call, and function_call_output back unchanged", async () => {
    captured.length = 0;
    nextHandler = () => responsesStream({ text: "done" });
    const provider = createProvider(config("openai-responses", "/v1"), "secret");
    const messages: Message[] = [
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: "reading",
        toolCalls: [{ id: "call_1", name: "read", arguments: '{"path":"a.ts"}' }],
        reasoning: [{ kind: "openai-responses", items: [{ type: "reasoning", id: "rs_1", encrypted_content: "FULL-ENC", summary: [] }] }],
      },
      { role: "tool", toolCallId: "call_1", toolName: "read", content: "file text" },
    ];
    const { response } = await collect(provider, messages);
    expect(response.text).toBe("done");
    const input = captured[0]!.body.input;
    expect(input[0]).toEqual({ role: "user", content: "hi" });
    expect(input[1]).toEqual({ type: "reasoning", id: "rs_1", encrypted_content: "FULL-ENC", summary: [] });
    expect(input[2]).toEqual({ role: "assistant", content: "reading" });
    expect(input[3]).toEqual({ type: "function_call", call_id: "call_1", name: "read", arguments: '{"path":"a.ts"}' });
    expect(input[4]).toEqual({ type: "function_call_output", call_id: "call_1", output: "file text" });
  });

  test("incomplete max_output_tokens becomes max_tokens", async () => {
    nextHandler = () => responsesStream({ text: "cut", incomplete: true });
    const provider = createProvider(config("openai-responses", "/v1"), "k");
    const { response } = await collect(provider, [{ role: "user", content: "hi" }]);
    expect(response.stopReason).toBe("max_tokens");
  });
});

describe("OpenAI-compatible chat provider", () => {
  test("streams text and tool calls through /chat/completions", async () => {
    captured.length = 0;
    nextHandler = () =>
      sseResponse([
        dataEvent(JSON.stringify({ choices: [{ delta: { content: "Hel" } }] })),
        dataEvent(JSON.stringify({ choices: [{ delta: { content: "lo" } }] })),
        dataEvent(JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_a", function: { name: "read", arguments: '{"pa' } }] } }] })),
        dataEvent(JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.ts"}' } }] }, finish_reason: "tool_calls" }] })),
        dataEvent(JSON.stringify({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 4 } })),
        dataEvent("[DONE]"),
      ]);
    const provider = createProvider(config("openai-chat", "/v1"), "key1");
    const { response, deltas } = await collect(provider, [{ role: "user", content: "hi" }]);
    expect(deltas).toBe("Hello");
    expect(response.toolCalls).toEqual([{ id: "call_a", name: "read", arguments: '{"path":"a.ts"}' }]);
    expect(response.usage).toEqual({ inputTokens: 3, outputTokens: 4 });
    expect(captured[0]!.path).toBe("/v1/chat/completions");
    expect(captured[0]!.body.stream).toBe(true);
  });
});

describe("Anthropic provider", () => {
  const thinkingStream = () =>
    sseResponse([
      "event: message_start\n" + dataEvent(JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 20, cache_read_input_tokens: 5 } } })),
      dataEvent(JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } })),
      dataEvent(JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "plan" } })),
      dataEvent(JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "SIG-A" } })),
      dataEvent(JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "SIG-B" } })),
      dataEvent(JSON.stringify({ type: "content_block_stop", index: 0 })),
      dataEvent(JSON.stringify({ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } })),
      dataEvent(JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hi" } })),
      dataEvent(JSON.stringify({ type: "content_block_stop", index: 1 })),
      dataEvent(JSON.stringify({ type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_1", name: "read", input: {} } })),
      dataEvent(JSON.stringify({ type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"path":' } })),
      dataEvent(JSON.stringify({ type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '"a.ts"}' } })),
      dataEvent(JSON.stringify({ type: "content_block_stop", index: 2 })),
      dataEvent(JSON.stringify({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 7 } })),
      dataEvent(JSON.stringify({ type: "message_stop" })),
    ]);

  test("captures thinking block with full signature and returns it first on the next request", async () => {
    captured.length = 0;
    nextHandler = thinkingStream;
    const provider = createProvider(config("anthropic", ""), "k");
    const { response, deltas } = await collect(provider, [{ role: "user", content: "hi" }]);
    expect(deltas).toBe("Hi");
    expect(response.text).toBe("Hi");
    expect(response.toolCalls).toEqual([{ id: "toolu_1", name: "read", arguments: '{"path":"a.ts"}' }]);
    const reasoning = response.reasoning?.[0];
    expect(reasoning).toEqual({ kind: "anthropic", blocks: [{ type: "thinking", thinking: "plan", signature: "SIG-ASIG-B" }] });
    expect(captured[0]!.path).toBe("/messages");
    expect(captured[0]!.headers["x-api-key"]).toBe("k");

    captured.length = 0;
    nextHandler = () => sseResponse([dataEvent(JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })), dataEvent(JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } })), dataEvent(JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" } }))]);
    const messages: Message[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "Hi", toolCalls: response.toolCalls, reasoning: response.reasoning },
      { role: "tool", toolCallId: "toolu_1", toolName: "read", content: "text" },
    ];
    await collect(provider, messages);
    const assistant = captured[0]!.body.messages[1];
    expect(assistant.role).toBe("assistant");
    expect(assistant.content[0]).toEqual({ type: "thinking", thinking: "plan", signature: "SIG-ASIG-B" });
    expect(assistant.content[1]).toEqual({ type: "text", text: "Hi" });
    expect(assistant.content[2]).toEqual({ type: "tool_use", id: "toolu_1", name: "read", input: { path: "a.ts" } });
    expect(captured[0]!.body.messages[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_1" });
  });
});

describe("Gemini provider", () => {
  const sigPart = { functionCall: { name: "read", args: { path: "a.ts" } }, thoughtSignature: "SIG-GEM" };

  test("keeps thoughtSignature parts and ignores thought text as answer", async () => {
    captured.length = 0;
    nextHandler = () =>
      sseResponse([
        dataEvent(JSON.stringify({ candidates: [{ content: { parts: [{ text: "thinking...", thought: true }, { text: "Hello " }] } }] })),
        dataEvent(JSON.stringify({ candidates: [{ content: { parts: [{ text: "there" }, sigPart] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 3 } })),
      ]);
    const provider = createProvider(config("gemini", "/v1beta"), "gkey");
    const { response, deltas } = await collect(provider, [{ role: "user", content: "hi" }]);
    expect(deltas).toBe("Hello there");
    expect(response.toolCalls).toEqual([{ id: "gemini_1", name: "read", arguments: '{"path":"a.ts"}' }]);
    expect(captured[0]!.path).toContain("/models/m:streamGenerateContent?alt=sse");
    expect(captured[0]!.headers["x-goog-api-key"]).toBe("gkey");
    const reasoning = response.reasoning?.[0];
    expect(reasoning?.kind).toBe("gemini");
    const parts = reasoning?.kind === "gemini" ? (reasoning.parts as any[]) : [];
    expect(parts.some((p) => p.thoughtSignature === "SIG-GEM")).toBe(true);
    expect(parts[0]).toEqual({ text: "thinking...", thought: true });

    // Round trip: the raw parts come back exactly as received.
    captured.length = 0;
    nextHandler = () => sseResponse([dataEvent(JSON.stringify({ candidates: [{ content: { parts: [{ text: "done" }] }, finishReason: "STOP" }] }))]);
    const messages: Message[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: response.text, toolCalls: response.toolCalls, reasoning: response.reasoning },
      { role: "tool", toolCallId: "gemini_1", toolName: "read", content: "file body" },
    ];
    await collect(provider, messages);
    const contents = captured[0]!.body.contents;
    expect(contents[1].role).toBe("model");
    expect(contents[1].parts).toEqual(parts);
    expect(contents[2].parts[0]).toEqual({ functionResponse: { name: "read", response: { result: "file body" } } });
  });
});

describe("errors and retries", () => {
  test("retries 500 then succeeds", async () => {
    let count = 0;
    nextHandler = () => {
      count += 1;
      if (count === 1) return new Response("boom", { status: 500 });
      return responsesStream({ text: "ok" });
    };
    const provider = createProvider(config("openai-responses", "/v1"), "k");
    const { response } = await collect(provider, [{ role: "user", content: "hi" }]);
    expect(count).toBe(2);
    expect(response.text).toBe("ok");
  });

  test("401 fails at once with provider text and no retry", async () => {
    let count = 0;
    nextHandler = () => {
      count += 1;
      return new Response('{"error":"bad key"}', { status: 401 });
    };
    const provider = createProvider(config("openai-responses", "/v1"), "bad");
    let caught: unknown;
    try {
      await collect(provider, [{ role: "user", content: "hi" }]);
    } catch (error) {
      caught = error;
    }
    expect(count).toBe(1);
    expect(caught).toBeInstanceOf(ProviderError);
    expect((caught as ProviderError).code).toBe("PROVIDER_AUTH");
    expect((caught as ProviderError).message).toContain("401");
    expect((caught as ProviderError).message).toContain("bad key");
    expect((caught as ProviderError).exitCode).toBe(1);
  });

  test("aborted signal stops the request", async () => {
    nextHandler = () => responsesStream({ text: "never" });
    const provider = createProvider(config("openai-responses", "/v1"), "k");
    const controller = new AbortController();
    controller.abort();
    let caught: unknown;
    try {
      await provider.stream({ model: "m", system: "", messages: [{ role: "user", content: "hi" }], tools: [], signal: controller.signal }, () => {});
    } catch (error) {
      caught = error;
    }
    expect((caught as Error).name).toBe("AbortError");
  });
});

void loadEnv;
