import { Composer } from "./input.ts";
import type { SessionMeta } from "../session.ts";

export type ToolStatus = "running" | "done" | "error" | "blocked";

export type Block =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; streaming?: boolean }
  | { kind: "tool"; id: string; name: string; args: string; status: ToolStatus; output: string; durationMs?: number }
  | { kind: "notice"; text: string }
  | { kind: "error"; text: string }
  | { kind: "compaction"; before: number; after: number };

export type ToolBlock = Extract<Block, { kind: "tool" }>;

export type OverlayKind = "help" | "model" | "resume" | "prompts" | "provider" | "confirm-clear" | "trust";

export interface ProviderChoice {
  name: string;
  needsKey: boolean;
  hasKey: boolean;
  baseUrl: string;
  model: string;
  /** Custom OpenAI-compatible setup: ask for base URL and model before the key. */
  setup?: boolean;
}

export interface ModelChoice {
  provider: string;
  model: string;
  contextWindow: number;
}

export type Overlay =
  | { kind: "help" }
  | { kind: "model"; index: number }
  | { kind: "resume"; index: number }
  | { kind: "prompts"; index: number }
  | { kind: "provider"; stage: "pick" | "url" | "model" | "key" | "testing"; providerIndex: number; key: string; baseUrl: string; model: string; error?: string }
  | { kind: "confirm-clear" }
  | { kind: "trust" };

export interface ApprovalState {
  tool: string;
  args: Record<string, unknown>;
}

export type UiState = "idle" | "thinking" | "running" | "waiting" | "stopped";

export interface StatusState {
  cwd: string;
  provider: string;
  model: string;
  mode: "build" | "plan";
  tokensUsed: number;
  contextWindow: number;
  state: UiState;
  detail?: string;
  git?: { branch: string; dirty: boolean };
  sessionId: string;
}

export interface AppState {
  blocks: Block[];
  composer: Composer;
  approval?: ApprovalState;
  overlay?: Overlay;
  overlayItems: {
    models: ModelChoice[];
    sessions: SessionMeta[];
    prompts: string[];
    providers: ProviderChoice[];
  };
  expandAll: boolean;
  expandedTools: Set<string>;
  /** Lines scrolled up from the bottom of the transcript. 0 = follow new output. */
  scrollOffset: number;
  newOutput: boolean;
  status: StatusState;
  spinnerFrame: number;
}

export function createInitialState(overrides: Partial<StatusState> = {}): AppState {
  return {
    blocks: [],
    composer: new Composer(),
    overlayItems: { models: [], sessions: [], prompts: [], providers: [] },
    expandAll: false,
    expandedTools: new Set<string>(),
    scrollOffset: 0,
    newOutput: false,
    status: {
      cwd: ".",
      provider: "",
      model: "",
      mode: "build",
      tokensUsed: 0,
      contextWindow: 200_000,
      state: "idle",
      sessionId: "",
      ...overrides,
    },
    spinnerFrame: 0,
  };
}
