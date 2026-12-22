import type { Message, ReasoningBlock, ToolCall, ToolSpec, Usage } from "../types.ts";
import { isAbortError, NozyError, ProviderError } from "../errors.ts";
import type { ProviderConfig } from "../config.ts";
import { createOpenAIResponsesProvider } from "./openai-responses.ts";
import { createOpenAIProvider } from "./openai.ts";
import { createAnthropicProvider } from "./anthropic.ts";
import { createGeminiProvider } from "./gemini.ts";

export interface ProviderRequest {
  model: string;
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  signal?: AbortSignal;
  maxTokens?: number;
}

export interface ProviderStreamEvent {
  type: "text_delta";
  text: string;
}

export interface ProviderResponse {
  text: string;
  toolCalls: ToolCall[];
  /** Opaque provider state (thinking blocks, thought signatures, reasoning items) to send back unchanged. */
  reasoning?: ReasoningBlock[];
  usage: Usage;
  stopReason: "stop" | "tool_calls" | "max_tokens";
}

export interface Provider {
  stream(request: ProviderRequest, emit: (event: ProviderStreamEvent) => void): Promise<ProviderResponse>;
}

export function createProvider(config: ProviderConfig, apiKey: string): Provider {
  switch (config.kind) {
    case "openai-responses":
      return createOpenAIResponsesProvider(config, apiKey);
    case "openai-chat":
      return createOpenAIProvider(config, apiKey);
    case "anthropic":
      return createAnthropicProvider(config, apiKey);
    case "gemini":
      return createGeminiProvider(config, apiKey);
    default:
      throw new NozyError("UNKNOWN_PROVIDER", `Unsupported provider kind: ${String((config as ProviderConfig).kind)}`, 2, 'Use "openai-responses", "openai-chat", "anthropic", or "gemini".');
  }
}

export function abortError(): Error {
  const error = new Error("Request cancelled.");
  error.name = "AbortError";
  return error;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    if (signal?.aborted) {
      clearTimeout(timer);
      reject(abortError());
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function retryDelayMs(): number {
  const raw = Number(process.env.NOZY_RETRY_DELAY_MS ?? 300);
  return Number.isFinite(raw) && raw >= 0 ? raw : 300;
}

/**
 * Fetch with a small retry for 429 and 5xx responses. Other errors fail at once
 * and keep the provider error text.
 */
export async function fetchWithRetry(url: string, init: RequestInit, signal?: AbortSignal, maxRetries = 2): Promise<Response> {
  let lastNetworkError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) throw abortError();
    try {
      const response = await fetch(url, { ...init, signal });
      if (response.ok) return response;
      const body = await response.text().catch(() => "");
      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt < maxRetries) {
        await wait(retryDelayMs() * (attempt + 1), signal);
        continue;
      }
      const detail = body.trim().slice(0, 2000) || response.statusText || "no response body";
      throw new ProviderError(`Provider returned ${response.status}: ${detail}`, response.status, retryable);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (isAbortError(error)) throw error;
      lastNetworkError = error;
      if (attempt < maxRetries) {
        await wait(retryDelayMs() * (attempt + 1), signal);
        continue;
      }
    }
  }
  throw new ProviderError(`Network error: ${(lastNetworkError as Error | undefined)?.message ?? "unknown error"}`);
}

export function parseArgsObject(text: string): Record<string, unknown> {
  if (text.trim() === "") return {};
  try {
    const value = JSON.parse(text) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Fall through to the empty object; tool validation reports the real error.
  }
  return {};
}

export function headersJson(extra: Record<string, string>): Record<string, string> {
  return { "content-type": "application/json", ...extra };
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}
