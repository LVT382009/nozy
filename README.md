# Nozy

A small, light terminal coding agent with a cozy garden TUI. Built with Bun and TypeScript.

## Run

```bash
bun install
bun src/cli.ts              # start the TUI
bun src/cli.ts -p "fix the failing test"
bun run build               # single executable in dist/nozy
```

## Providers

| Provider | Kind | Key env |
|---|---|---|
| `openai` | OpenAI Responses API | `OPENAI_API_KEY` |
| `anthropic` | Anthropic Messages | `ANTHROPIC_API_KEY` |
| `gemini` | Gemini generateContent | `GEMINI_API_KEY` |
| `openai-compatible` | OpenAI Chat Completions | `OPENAI_COMPATIBLE_API_KEY` |

Use any OpenAI-compatible endpoint (OpenRouter, Ollama, LM Studio, Groq, ...):

- In the TUI first-run picker, choose `openai-compatible` and enter the base URL, model, and key. Nozy saves it to `~/.nozy/models.json` and `~/.nozy/config.json`.
- Or set env vars: `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_API_KEY`, then run `nozy --provider openai-compatible --model <model>`.
- Or edit `~/.nozy/models.json`:

```json
{
  "providers": {
    "openai-compatible": {
      "baseUrl": "https://example.com/v1",
      "models": [{ "id": "my-model", "contextWindow": 128000 }]
    }
  }
}
```

## Checks

```bash
bunx tsc --noEmit
bun test
bun run build
```

## Files

- `~/.nozy/config.json` — saved provider, model, and keys
- `~/.nozy/models.json` — custom providers and models
- `~/.nozy/sessions/` — session history (JSONL)
- `.nozy/policy.json`, `.nozy/hooks.json`, `.nozy/prompts/*.md` — project settings (off until trusted)
- `v0.1-build.md` — full v0.1 plan
