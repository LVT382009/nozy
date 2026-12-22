import type { Screen } from "./screen.ts";
import type { Style } from "./theme.ts";
import { displayWidth, truncate } from "./text.ts";
import { formatTokens, toolArgsSummary } from "./format.ts";
import type { AppState } from "./state.ts";
import type { SessionMeta } from "../session.ts";

interface ModalLine {
  text: string;
  style?: Style;
  selected?: boolean;
}

function modal(screen: Screen, title: string, body: ModalLine[], footer: string, maxWidth = 80): void {
  const { width, height } = screen;
  // Include the 2-column selection prefix so long help lines are never cut.
  const longest = Math.max(displayWidth(title) + 2, displayWidth(footer), ...body.map((line) => displayWidth(line.text) + 2));
  const w = Math.min(Math.max(52, longest + 4), maxWidth, width - 4);
  const maxBody = Math.max(1, height - 7);
  const visible = body.slice(0, maxBody);
  const h = Math.min(visible.length + 5, height - 2);
  const x = Math.max(0, Math.floor((width - w) / 2));
  const y = Math.max(0, Math.floor((height - h) / 2));
  screen.fill(x, y, w, h, " ", { bg: "panel" });
  screen.box(x, y, w, h, { fg: "borderFocus", bg: "panel" }, { bg: "panel" });
  screen.text(x + 2, y + 1, truncate(title, w - 4), { fg: "brand", bg: "panel", bold: true }, w - 4);
  for (let i = 0; i < visible.length && y + 3 + i < y + h - 2; i++) {
    const line = visible[i]!;
    const style: Style = line.selected ? { fg: "text", bg: "highlight", bold: true } : { bg: "panel", fg: "text", ...(line.style ?? {}) };
    if (line.selected) screen.fill(x + 1, y + 3 + i, w - 2, 1, " ", { bg: "highlight" });
    const prefix = line.selected ? "› " : "  ";
    screen.text(x + 2, y + 3 + i, truncate(prefix + line.text, w - 4), style, w - 4);
  }
  screen.text(x + 2, y + h - 2, truncate(footer, w - 4), { fg: "muted", bg: "panel", dim: true }, w - 4);
}

function windowAround<T>(items: T[], index: number, size: number): { slice: T[]; start: number } {
  if (items.length <= size) return { slice: items, start: 0 };
  const start = Math.max(0, Math.min(index - Math.floor(size / 2), items.length - size));
  return { slice: items.slice(start, start + size), start };
}

function formatDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Draw the active approval card above the composer. */
export function drawApproval(screen: Screen, state: AppState, y: number): void {
  const approval = state.approval;
  if (!approval) return;
  const { width } = screen;
  const h = 5;
  screen.fill(0, y, width, h, " ", { bg: "highlight" });
  screen.box(0, y, width, h, { fg: "yellow", bg: "highlight" }, { bg: "highlight" });
  const summary = toolArgsSummary(approval.tool, JSON.stringify(approval.args));
  screen.text(2, y + 1, truncate(`Allow ${approval.tool}?`, width - 4), { fg: "tool", bg: "highlight", bold: true }, width - 4);
  screen.text(2, y + 2, truncate(summary, width - 4), { fg: "text", bg: "highlight" }, width - 4);
  screen.text(2, y + 3, truncate("y allow once · n deny · a allow this tool for this session", width - 4), { fg: "muted", bg: "highlight" }, width - 4);
}

/** Draw the centered modal for the active overlay. */
export function drawOverlay(screen: Screen, state: AppState): void {
  const overlay = state.overlay;
  if (!overlay) return;
  switch (overlay.kind) {
    case "help": {
      modal(
        screen,
        "Nozy help",
        [
          { text: "Keys", style: { fg: "brand", bold: true } },
          { text: "Enter send · Ctrl+J new line · Up/Down history" },
          { text: "Tab build/plan mode · Ctrl+O tool output" },
          { text: "PgUp/PgDn scroll · Esc/Ctrl+C stop a turn" },
          { text: "y allow once · n deny · a allow for this session" },
          { text: "" },
          { text: "Commands", style: { fg: "brand", bold: true } },
          { text: "/help  /model [provider/model]  /clear" },
          { text: "/compact [focus]  /prompts  /quit" },
          { text: "" },
          { text: "Risky tools ask first. Plan mode is read-only." },
        ],
        "Esc or Enter to close",
      );
      break;
    }
    case "model": {
      const items = state.overlayItems.models;
      const { slice, start } = windowAround(items, overlay.index, 10);
      const body: ModalLine[] = slice.map((item, i) => {
        const index = start + i;
        const current = item.provider === state.status.provider && item.model === state.status.model;
        return {
          text: `${item.provider}/${item.model}  ${formatTokens(item.contextWindow)} ctx${current ? "  ✓" : ""}`,
          style: { fg: "text" },
          selected: index === overlay.index,
        };
      });
      if (body.length === 0) body.push({ text: "No models found. Add one in ~/.nozy/models.json." });
      modal(screen, "Choose a model", body, "↑↓ move · Enter switch · Esc close", 80);
      break;
    }
    case "resume": {
      const items = state.overlayItems.sessions;
      const { slice, start } = windowAround(items, overlay.index, 10);
      const body: ModalLine[] = slice.map((meta, i) => ({
        text: `${truncate(meta.title ?? "(untitled)", 28)}  ${meta.id}  ${formatDate(meta.updatedAt || meta.createdAt)}`,
        style: { fg: "text" },
        selected: start + i === overlay.index,
      }));
      if (body.length === 0) body.push({ text: "No sessions in this folder yet." });
      modal(screen, "Resume a session", body, "↑↓ move · Enter resume · Esc close", 78);
      break;
    }
    case "prompts": {
      const items = state.overlayItems.prompts;
      const { slice, start } = windowAround(items, overlay.index, 10);
      const body: ModalLine[] = slice.map((name, i) => ({
        text: `/${name}`,
        style: { fg: "text" },
        selected: start + i === overlay.index,
      }));
      if (body.length === 0) body.push({ text: "No prompt files. Add .nozy/prompts/<name>.md in this folder." });
      modal(screen, "Project prompts", body, "↑↓ move · Enter put in composer · Esc close");
      break;
    }
    case "provider": {
      const items = state.overlayItems.providers;
      if (overlay.stage === "pick") {
        const body: ModalLine[] = items.map((p, i) => ({
          text: p.setup ? `${p.name}  add base URL, model, key` : `${p.name}  ${p.hasKey ? "key found" : p.needsKey ? "needs key" : "local, no key"}`,
          style: { fg: "text" },
          selected: i === overlay.providerIndex,
        }));
        modal(screen, "Welcome to Nozy — pick a provider", body, "↑↓ move · Enter choose · Esc quit");
      } else if (overlay.stage === "url" || overlay.stage === "model") {
        const isUrl = overlay.stage === "url";
        const value = isUrl ? overlay.baseUrl : overlay.model;
        const body: ModalLine[] = [
          { text: "Provider: openai-compatible", style: { fg: "text" } },
          isUrl
            ? { text: "Enter the base URL of the OpenAI-compatible API.", style: { fg: "muted" } }
            : { text: "Enter the model id that this endpoint serves.", style: { fg: "muted" } },
          { text: value === "" ? (isUrl ? "https://example.com/v1" : "(empty)") : value, style: { fg: "text", bold: true } },
        ];
        if (overlay.error) body.push({ text: `Error: ${overlay.error}`, style: { fg: "error" } });
        modal(screen, isUrl ? "Base URL" : "Model", body, "Enter continue · Esc back");
      } else if (overlay.stage === "key") {
        const p = items[overlay.providerIndex];
        const masked = overlay.key === "" ? "" : "•".repeat(Math.min(overlay.key.length, 48));
        const body: ModalLine[] = [
          { text: `Provider: ${p?.name ?? ""}`, style: { fg: "text" } },
          p?.needsKey
            ? { text: "Paste your API key. It is saved to ~/.nozy/config.json.", style: { fg: "muted" } }
            : { text: "This provider uses a local URL. A key is optional.", style: { fg: "muted" } },
          { text: masked === "" ? (p?.needsKey ? "(empty)" : "(no key)") : masked, style: { fg: "text", bold: true } },
        ];
        if (overlay.error) body.push({ text: `Error: ${overlay.error}`, style: { fg: "error" } });
        modal(screen, "API key", body, "Enter test and save · Esc back");
      } else {
        modal(screen, "API key", [{ text: "Testing the key with a small request…", style: { fg: "muted" } }], "Please wait");
      }
      break;
    }
    case "confirm-clear": {
      modal(
        screen,
        "Start a new session?",
        [{ text: "The transcript on screen will be cleared and a new session file starts." }],
        "y or Enter: yes · n or Esc: no",
      );
      break;
    }
    case "trust": {
      modal(
        screen,
        "Trust this project?",
        [
          { text: "This folder has a .nozy folder. It can run hooks, change tool policy," },
          { text: "change model URLs, and add slash prompts." },
          { text: "Trust it only if you know where the folder came from." },
        ],
        "y trust and continue · n skip .nozy files",
      );
      break;
    }
  }
}

export type { SessionMeta };
