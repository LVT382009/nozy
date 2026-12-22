import { APP_VERSION } from "./session.ts";
import { EXIT, NozyError } from "./errors.ts";
import { TOOL_NAMES } from "./tools/index.ts";
import { listSessions } from "./session.ts";
import { hasProjectConfig, isTrusted, nozyPaths, trustProject, type NozyPaths } from "./config.ts";
import { resolveCwd, AgentRuntime } from "./runtime.ts";
import { runHeadless, type OutputFormat } from "./headless.ts";

export interface CliArgs {
  prompt?: string;
  print: boolean;
  format: OutputFormat;
  tools?: Set<string> | null;
  model?: string;
  provider?: string;
  cwd?: string;
  maxSteps?: number;
  yes: boolean;
  plan: boolean;
  trust: boolean;
  continue: boolean;
  resume: boolean;
  session?: string;
  version: boolean;
  help: boolean;
}

const HELP_TEXT = `nozy ${APP_VERSION} — a small, cozy terminal coding agent

USAGE
  nozy                          Start the TUI in the current folder
  nozy -p "<prompt>"            Run one prompt and print the answer
  cat log.txt | nozy -p "find the bug"

OPTIONS
  -p, --print [prompt]          Headless mode. The prompt can also come from stdin.
  --format text|json|jsonl      Headless output format (default: text)
  --tools read,edit,bash        Tools the model may use: list, all, or none
  --model provider/model        Pick a model, for example anthropic/claude-opus-5-5
  --provider name               Pick a provider: openai, anthropic, gemini, openai-compatible, or one from models.json
  --cwd path                    Run in another folder
  --max-steps N                 Max model steps per turn (default: 20)
  --yes                         Approve risky tools for this run (never overrides a deny rule)
  --plan                        Read-only plan mode
  --trust                       Trust .nozy files in this folder (hooks, policy, models, prompts)
  --continue                    Resume the newest session in this folder
  --resume                      TUI: open the session picker. Headless: list sessions and exit 2.
  --session <id>                Load a session by id or prefix
  --version                     Print the version
  --help                        Print this help

TUI KEYS
  Enter send · Ctrl+J new line · Up/Down history · PgUp/PgDn scroll
  Tab build/plan mode · Ctrl+O tool output · Esc/Ctrl+C stop a turn
  y allow once · n deny · a allow this tool for this session
  Esc closes an overlay · Ctrl+C clears the composer · Ctrl+C again exits

COMMANDS
  /help  /model [provider/model]  /clear  /compact [focus]  /prompts  /quit

ENV
  OPENAI_API_KEY · ANTHROPIC_API_KEY · GEMINI_API_KEY
  OPENAI_COMPATIBLE_BASE_URL and OPENAI_COMPATIBLE_API_KEY for any OpenAI-compatible API

EXIT CODES
  0 done · 1 failure · 2 bad arguments or config · 3 step limit
  4 loop guard · 5 permission, policy, plan, or hook block · 130 cancelled

FILES
  ~/.nozy/config.json   saved provider, model, and key
  ~/.nozy/models.json   custom providers and models
  ~/.nozy/sessions/     session history (JSONL)
  .nozy/policy.json     tool and bash rules
  .nozy/hooks.json      hook commands
  .nozy/prompts/*.md    slash prompt commands
`;

function usageError(message: string, suggestion: string): NozyError {
  return new NozyError("BAD_ARGUMENTS", message, EXIT.usage, suggestion);
}

function takeValue(argv: string[], index: number, flag: string, inline: string | undefined): { value: string; next: number } {
  if (inline !== undefined) {
    if (inline === "") throw usageError(`Flag ${flag} needs a value.`, `Run nozy --help to see the flags.`);
    return { value: inline, next: index };
  }
  const next = argv[index + 1];
  if (next === undefined) throw usageError(`Flag ${flag} needs a value.`, `Run nozy --help to see the flags.`);
  return { value: next, next: index + 1 };
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    print: false,
    format: "text",
    yes: false,
    plan: false,
    trust: false,
    continue: false,
    resume: false,
    version: false,
    help: false,
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!;
    if (raw === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (raw === "-p" || raw === "--print") {
      args.print = true;
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("-") && args.prompt === undefined && positional.length === 0) {
        args.prompt = next;
        i++;
      } else if (next !== undefined && !next.startsWith("-")) {
        positional.push(next);
        i++;
      }
      continue;
    }
    if (!raw.startsWith("-")) {
      positional.push(raw);
      continue;
    }
    const eq = raw.indexOf("=");
    const flag = raw.startsWith("--") && eq !== -1 ? raw.slice(0, eq) : raw;
    const inline = raw.startsWith("--") && eq !== -1 ? raw.slice(eq + 1) : undefined;
    switch (flag) {
      case "--format": {
        const { value, next } = takeValue(argv, i, flag, inline);
        i = next;
        if (value !== "text" && value !== "json" && value !== "jsonl") {
          throw usageError(`Unknown format "${value}".`, "Use --format text, --format json, or --format jsonl.");
        }
        args.format = value;
        break;
      }
      case "--tools": {
        const { value, next } = takeValue(argv, i, flag, inline);
        i = next;
        const trimmed = value.trim();
        if (trimmed === "all") args.tools = null;
        else if (trimmed === "none") args.tools = new Set();
        else {
          const names = trimmed.split(",").map((s) => s.trim()).filter(Boolean);
          if (names.length === 0) throw usageError("--tools needs a tool list.", `Use --tools ${TOOL_NAMES.join(",")}, --tools all, or --tools none.`);
          for (const name of names) {
            if (!(TOOL_NAMES as readonly string[]).includes(name)) {
              throw usageError(`Unknown tool "${name}".`, `Known tools: ${TOOL_NAMES.join(", ")}.`);
            }
          }
          args.tools = new Set(names);
        }
        break;
      }
      case "--model": {
        const { value, next } = takeValue(argv, i, flag, inline);
        i = next;
        args.model = value;
        break;
      }
      case "--provider": {
        const { value, next } = takeValue(argv, i, flag, inline);
        i = next;
        args.provider = value;
        break;
      }
      case "--cwd": {
        const { value, next } = takeValue(argv, i, flag, inline);
        i = next;
        args.cwd = value;
        break;
      }
      case "--max-steps": {
        const { value, next } = takeValue(argv, i, flag, inline);
        i = next;
        const num = Number(value);
        if (!Number.isInteger(num) || num < 1 || num > 1000) {
          throw usageError(`Bad --max-steps value "${value}".`, "Use a whole number from 1 to 1000.");
        }
        args.maxSteps = num;
        break;
      }
      case "--session": {
        const { value, next } = takeValue(argv, i, flag, inline);
        i = next;
        args.session = value;
        break;
      }
      case "--yes":
        if (inline !== undefined) throw usageError("--yes takes no value.", "Use --yes on its own.");
        args.yes = true;
        break;
      case "--plan":
        args.plan = true;
        break;
      case "--trust":
        args.trust = true;
        break;
      case "--continue":
        args.continue = true;
        break;
      case "--resume":
        args.resume = true;
        break;
      case "--version":
      case "-v":
        args.version = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        throw usageError(`Unknown flag "${raw}".`, "Run nozy --help to see the flags.");
    }
  }
  if (positional.length > 0) {
    const joined = positional.join(" ");
    args.prompt = args.prompt ? `${args.prompt}\n${joined}` : joined;
  }
  const pickers = [args.continue, args.resume, args.session !== undefined].filter(Boolean).length;
  if (pickers > 1) throw usageError("Use only one of --continue, --resume, or --session.", "Pick one way to choose a session.");
  return args;
}

function reportError(error: unknown, format: OutputFormat): number {
  const nozy = error instanceof NozyError ? error : undefined;
  const message = error instanceof Error ? error.message : String(error);
  const code = nozy?.code ?? "RUNTIME_ERROR";
  const suggestion = nozy?.suggestion ?? "";
  const exitCode = nozy?.exitCode ?? EXIT.failure;
  if (format === "json" || format === "jsonl") {
    process.stderr.write(`${JSON.stringify({ error: true, code, message, suggestion, exitCode })}\n`);
  } else {
    process.stderr.write(`ERROR: ${message}\n`);
    if (suggestion) process.stderr.write(`Next step: ${suggestion}\n`);
  }
  return exitCode;
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  try {
    return await new Response(Bun.stdin.stream()).text();
  } catch {
    return "";
  }
}

async function runHeadlessCli(args: CliArgs, cwd: string, paths: NozyPaths): Promise<number> {
  const format = args.format;

  // Project .nozy files run code or change rules. They stay off until the project is trusted.
  if (hasProjectConfig(cwd) && !isTrusted(cwd, paths)) {
    process.stderr.write("note: .nozy files in this folder are ignored until trusted. Run nozy --trust here to enable hooks, policy, models, and prompts.\n");
  }

  // In headless mode --resume prints the session list and exits with code 2.
  if (args.resume && args.session === undefined) {
    const sessions = listSessions(paths, cwd);
    if (format === "json" || format === "jsonl") {
      process.stdout.write(`${JSON.stringify({ sessions, message: "--resume needs a terminal. Use --session <id> in headless mode." })}\n`);
    } else {
      process.stdout.write(sessions.length === 0 ? "No sessions in this folder.\n" : `${sessions.map((s) => `${s.id}  ${s.updatedAt}  ${s.title ?? "(untitled)"}`).join("\n")}\n`);
      process.stdout.write("Headless mode cannot open the picker. Use --session <id>.\n");
    }
    return EXIT.usage;
  }

  let prompt = args.prompt ?? "";
  const stdinText = await readStdin();
  if (stdinText.trim() !== "") prompt = prompt.trim() !== "" ? `${prompt}\n${stdinText}` : stdinText;
  if (prompt.trim() === "") {
    throw usageError("No prompt given.", 'Pass a prompt with -p "your question", or pipe text on stdin.');
  }

  let resumeId = args.session;
  if (args.continue) {
    const newest = listSessions(paths, cwd)[0];
    if (!newest) {
      throw new NozyError("NO_SESSION", "No session to continue in this folder.", EXIT.usage, "Run a prompt first, or omit --continue.");
    }
    resumeId = newest.id;
  }

  const runtime = new AgentRuntime({
    cwd,
    paths,
    ...(args.model ? { modelSpec: args.model } : {}),
    ...(args.provider ? { providerName: args.provider } : {}),
    ...(resumeId ? { resumeId } : {}),
    autoApprove: args.yes,
    planMode: args.plan,
    ...(args.tools !== undefined ? { tools: args.tools } : {}),
    ...(args.maxSteps ? { maxSteps: args.maxSteps } : {}),
  });

  const controller = new AbortController();
  const onSignal = (): void => {
    if (controller.signal.aborted) process.exit(EXIT.cancelled);
    controller.abort();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    return await runHeadless(runtime, prompt, format, controller.signal, {
      write: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    });
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    return reportError(error, "text");
  }
  if (args.version) {
    process.stdout.write(`nozy ${APP_VERSION}\n`);
    return EXIT.ok;
  }
  if (args.help) {
    process.stdout.write(HELP_TEXT);
    return EXIT.ok;
  }

  let cwd: string;
  try {
    cwd = resolveCwd(args.cwd);
  } catch (error) {
    return reportError(error, args.format);
  }
  const paths = nozyPaths();
  if (args.trust) {
    try {
      trustProject(cwd, paths);
      if (args.print) process.stderr.write(`Trusted .nozy files for ${cwd}.\n`);
    } catch (error) {
      return reportError(error, args.format);
    }
  }

  const canUseTui = !args.print && process.stdout.isTTY === true && process.stdin.isTTY === true;
  if (canUseTui) {
    try {
      const { runTui } = await import("./tui/app.ts");
      return await runTui({
        cwd,
        paths,
        ...(args.model ? { modelSpec: args.model } : {}),
        ...(args.provider ? { providerName: args.provider } : {}),
        continueSession: args.continue,
        resumePicker: args.resume,
        ...(args.session ? { resumeId: args.session } : {}),
        planMode: args.plan,
        ...(args.tools !== undefined ? { tools: args.tools } : {}),
        ...(args.maxSteps ? { maxSteps: args.maxSteps } : {}),
      });
    } catch (error) {
      return reportError(error, "text");
    }
  }

  try {
    return await runHeadlessCli(args, cwd, paths);
  } catch (error) {
    if (args.continue && error instanceof NozyError && error.code === "NO_SESSION") return reportError(error, args.format);
    return reportError(error, args.format);
  }
}


if (import.meta.main) {
  main()
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      process.stderr.write(`ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(EXIT.failure);
    });
}
