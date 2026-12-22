import type { Screen } from "./screen.ts";
import type { Style } from "./theme.ts";
import { displayWidth, truncate, wrapText } from "./text.ts";
import { renderMarkdown, type StyledSpan } from "./markdown.ts";
import { drawApproval, drawOverlay } from "./overlays.ts";
import { formatTokens, toolArgsSummary } from "./format.ts";
import type { AppState, ToolBlock } from "./state.ts";

export const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export interface FrameLayout {
  composerY: number;
  caretY: number;
  caretX: number;
  showCursor: boolean;
}

const PLAIN: Style = {};

function blank(): StyledSpan[] {
  return [];
}

function pushWrapped(lines: StyledSpan[][], text: string, width: number, prefix: string, prefixStyle: Style, textStyle: Style): void {
  const avail = Math.max(4, width - displayWidth(prefix));
  const wrapped = wrapText(text, avail);
  for (const part of wrapped) {
    lines.push([
      { text: prefix, style: prefixStyle },
      { text: part, style: textStyle },
    ]);
  }
}

function toolBlockLines(block: ToolBlock, state: AppState, width: number): StyledSpan[][] {
  const lines: StyledSpan[][] = [];
  const glyph = block.status === "running" ? SPINNER[state.spinnerFrame % SPINNER.length]! : block.status === "done" ? "✓" : block.status === "blocked" ? "■" : "✗";
  const color = block.status === "running" ? "tool" : block.status === "done" ? "success" : block.status === "blocked" ? "muted" : "error";
  const word = block.status === "running" ? "running" : block.status === "done" ? "done" : block.status === "blocked" ? "blocked" : "failed";
  const time = block.durationMs !== undefined ? `  ${block.durationMs}ms` : "";
  const right = `${word}${time}`;
  const rightWidth = displayWidth(right);
  const argsAvail = Math.max(4, width - 16 - rightWidth);
  const args = truncate(toolArgsSummary(block.name, block.args), argsAvail);
  const left: StyledSpan[] = [
    { text: "  ", style: PLAIN },
    { text: glyph, style: { fg: color } },
    { text: " ", style: PLAIN },
    { text: block.name.padEnd(5), style: { fg: "tool", bold: true } },
    { text: "  ", style: PLAIN },
    { text: args, style: { fg: "text" } },
  ];
  const used = left.reduce((sum, s) => sum + displayWidth(s.text), 0);
  const gap = width - used - rightWidth;
  if (gap > 0) left.push({ text: " ".repeat(gap), style: PLAIN });
  if (gap > 0) left.push({ text: right, style: { fg: color } });
  lines.push(left);

  const expanded = state.expandAll || state.expandedTools.has(block.id);
  if (expanded) {
    if (block.output === "") lines.push([{ text: "  └ (no output yet)", style: { fg: "muted", dim: true } }]);
    for (const outLine of block.output.split(/\r?\n/)) {
      for (const piece of wrapText(outLine === "" ? " " : outLine, Math.max(8, width - 8))) {
        lines.push([
          { text: "  │ ", style: { fg: "border" } },
          { text: piece, style: { fg: "text" } },
        ]);
      }
    }
  } else if (block.status !== "running" && block.output !== "") {
    lines.push([
      { text: "  └ ", style: { fg: "muted" } },
      { text: "Ctrl+O to open output", style: { fg: "muted", dim: true } },
    ]);
  }
  lines.push(blank());
  return lines;
}

export function welcomeLines(state: AppState, width: number): StyledSpan[][] {
  const lines: StyledSpan[][] = [];
  lines.push([
    { text: "  ✦ ", style: { fg: "brand", bold: true } },
    { text: "Welcome to Nozy", style: { fg: "brand", bold: true } },
  ]);
  lines.push([{ text: "    A small, cozy agent for your code.", style: { fg: "muted" } }]);
  lines.push(blank());
  lines.push([{ text: "  Try", style: { fg: "muted", dim: true } }]);
  const examples = ["add a retry to the fetch helper", "explain src/session.ts", "find and fix the failing test"];
  for (const example of examples) {
    lines.push([
      { text: "  › ", style: { fg: "teal", bold: true } },
      { text: truncate(example, Math.max(10, width - 6)), style: { fg: "text" } },
    ]);
  }
  lines.push(blank());
  lines.push([{ text: truncate("  Enter send · Ctrl+J new line · Tab build/plan · Ctrl+O tools · / commands", width - 2), style: { fg: "muted" } }]);
  lines.push(blank());
  lines.push([
    { text: "  ", style: PLAIN },
    { text: `${state.status.provider} / ${state.status.model}`, style: { fg: "info" } },
  ]);
  return lines;
}

/** Build every transcript line, before scrolling. */
export function buildTranscript(state: AppState, width: number): StyledSpan[][] {
  const lines: StyledSpan[][] = [];
  if (state.blocks.length === 0) return welcomeLines(state, width);

  for (const block of state.blocks) {
    if (block.kind === "user") {
      lines.push([{ text: "  YOU", style: { fg: "teal", bold: true } }]);
      pushWrapped(lines, block.text, width, "  │ ", { fg: "teal" }, { fg: "text" });
      lines.push(blank());
    } else if (block.kind === "assistant") {
      if (block.text.trim() === "" && block.streaming) {
        lines.push([{ text: "  NOZY", style: { fg: "brand", bold: true } }]);
        lines.push([{ text: "  ", style: PLAIN }, { text: `${SPINNER[state.spinnerFrame % SPINNER.length]} thinking…`, style: { fg: "muted" } }]);
        lines.push(blank());
        continue;
      }
      lines.push([{ text: "  NOZY", style: { fg: "brand", bold: true } }]);
      const rendered = renderMarkdown(block.text, Math.max(8, width - 4));
      for (let i = 0; i < rendered.length; i++) {
        const spans: StyledSpan[] = [{ text: "  ", style: PLAIN }, ...rendered[i]!.spans];
        if (block.streaming && i === rendered.length - 1) spans.push({ text: "▌", style: { fg: "brand" } });
        lines.push(spans);
      }
      lines.push(blank());
    } else if (block.kind === "tool") {
      lines.push(...toolBlockLines(block, state, width));
    } else if (block.kind === "notice") {
      pushWrapped(lines, block.text, width, "  · ", { fg: "tool" }, { fg: "tool" });
      lines.push(blank());
    } else if (block.kind === "error") {
      lines.push([{ text: "  ┃ ERROR", style: { fg: "error", bold: true } }]);
      for (const textLine of block.text.split(/\r?\n/)) {
        for (const piece of wrapText(textLine === "" ? " " : textLine, Math.max(8, width - 6))) {
          lines.push([
            { text: "  ┃ ", style: { fg: "error" } },
            { text: piece, style: { fg: "error" } },
          ]);
        }
      }
      lines.push(blank());
    } else if (block.kind === "compaction") {
      const text = `── context compacted · ${formatTokens(block.before)} → ${formatTokens(block.after)} tokens ──`;
      lines.push([{ text: `  ${truncate(text, width - 4)}`, style: { fg: "muted" } }]);
      lines.push(blank());
    }
  }
  return lines;
}

function drawSpanLine(screen: Screen, y: number, spans: StyledSpan[]): void {
  let x = 0;
  for (const span of spans) {
    if (span.text === "") continue;
    // Transcript lines default to dark ink on the cream canvas unless a span sets its own color.
    const used = screen.text(x, y, span.text, { fg: "text", bg: "canvas", ...span.style }, screen.width - x);
    x += used;
    if (x >= screen.width) break;
  }
}

function drawSmallTerminal(screen: Screen): void {
  const { width, height } = screen;
  const w = Math.min(38, width - 2);
  const h = Math.min(5, height - 2);
  if (w < 10 || h < 3) return;
  const x = Math.max(0, Math.floor((width - w) / 2));
  const y = Math.max(0, Math.floor((height - h) / 2));
  screen.box(x, y, w, h, { fg: "borderFocus", bg: "panel" }, { bg: "panel" });
  screen.text(x + 2, y + 1, truncate("Terminal too small", w - 4), { fg: "brand", bg: "panel", bold: true }, w - 4);
  if (h > 3) screen.text(x + 2, y + 2, truncate("Nozy needs at least 50 x 12. Now: " + `${width} x ${height}`, w - 4), { fg: "text", bg: "panel" }, w - 4);
}

/** Draw one full frame from state and return where the hardware cursor goes. */
export function drawFrame(screen: Screen, state: AppState): FrameLayout {
  const { width, height } = screen;
  screen.clear({ bg: "canvas" });
  screen.fill(0, 0, width, height, " ", { bg: "canvas" });

  if (width < 50 || height < 12) {
    drawSmallTerminal(screen);
    return { composerY: 0, caretY: 0, caretX: 0, showCursor: false };
  }

  // Header card
  screen.box(0, 0, width, 3, { fg: "border", bg: "panel" }, { bg: "panel" });
  const brand = "◆ NOZY";
  screen.text(2, 1, brand, { fg: "brand", bg: "panel", bold: true });
  const folder = truncate(state.status.cwd.split(/[\\/]/).filter(Boolean).pop() ?? state.status.cwd, Math.max(8, Math.floor(width / 3)));
  screen.text(2 + displayWidth(brand) + 2, 1, folder, { fg: "muted", bg: "panel" });
  const mode = state.status.mode === "plan" ? "plan" : "build";
  const modeColor = state.status.mode === "plan" ? "info" : "tool";
  const right = width >= 72 ? `${mode} · ${state.status.model}` : state.status.model;
  const rightText = truncate(right, Math.max(8, Math.floor(width / 2)));
  const rightX = width - displayWidth(rightText) - 2;
  const modeWidth = state.status.mode === "plan" ? 4 : 5;
  screen.text(rightX, 1, rightText, { fg: "info", bg: "panel" });
  if (width >= 72) screen.text(rightX, 1, mode, { fg: modeColor, bg: "panel", bold: true }, modeWidth);

  // Bottom-up layout: status row, hint row, composer, optional approval card
  const statusY = height - 1;
  const hintY = height - 2;
  const textWidth = Math.max(10, width - 6);
  const busy = state.status.state === "thinking" || state.status.state === "running" || state.status.state === "waiting";
  const layout = state.composer.layout(textWidth);
  const innerH = Math.min(4, Math.max(1, layout.cursorRow + 1, layout.totalLines));
  const composerH = innerH + 2;
  const composerY = hintY - composerH;
  const approvalH = state.approval ? 5 : 0;
  const approvalY = composerY - approvalH;
  const transcriptTop = 4;
  const transcriptBottom = approvalY - 1;
  const regionH = Math.max(1, transcriptBottom - transcriptTop + 1);

  // Transcript (owns all scroll)
  const all = buildTranscript(state, width);
  const maxScroll = Math.max(0, all.length - regionH);
  const offset = Math.max(0, Math.min(state.scrollOffset, maxScroll));
  const start = maxScroll - offset;
  for (let r = 0; r < regionH; r++) {
    const line = all[start + r];
    if (line && line.length > 0) drawSpanLine(screen, transcriptTop + r, line);
  }
  if (offset > 0 && state.newOutput) {
    const hint = "↓ new output";
    const hx = width - displayWidth(hint) - 2;
    screen.text(hx, transcriptBottom, ` ${hint} `, { fg: "tool", bg: "panelAlt", bold: true }, width - hx);
  }

  // Approval card above the composer
  if (state.approval) drawApproval(screen, state, approvalY);

  // Composer
  screen.box(0, composerY, width, composerH, { fg: "borderFocus", bg: "panel" }, { bg: "panel" });
  screen.text(2, composerY + 1, "›", { fg: "brand", bg: "panel", bold: true });
  const topRow = layout.cursorRow >= innerH ? layout.cursorRow - innerH + 1 : 0;
  for (let r = 0; r < innerH; r++) {
    const line = layout.lines[topRow + r];
    if (!line) break;
    screen.text(4, composerY + 1 + r, truncate(line.text, textWidth), { fg: "text", bg: "panel" }, textWidth);
  }
  if (state.composer.text === "" && !busy && !state.overlay && !state.approval) {
    screen.text(4, composerY + 1, truncate("Ask Nozy to build, fix, or explain…", textWidth), { fg: "muted", bg: "panel" }, textWidth);
  }

  // Hint row
  let hint: string;
  if (state.approval) hint = "y allow once · n deny · a allow for this session";
  else if (state.overlay) hint = "↑↓ move · Enter select · Esc close";
  else hint = "Enter send · Ctrl+J new line · Tab plan/build · Ctrl+O tools · / commands";
  screen.text(2, hintY, truncate(hint, width - 4), { fg: "muted", bg: "canvas", dim: true }, width - 4);

  // Status row: token meter, git branch, session id, state word
  const ratio = state.status.contextWindow > 0 ? Math.min(1, state.status.tokensUsed / state.status.contextWindow) : 0;
  const filled = Math.round(ratio * 8);
  const meterText = `ctx ${"▰".repeat(filled)}${"▱".repeat(8 - filled)} ${formatTokens(state.status.tokensUsed)} / ${formatTokens(state.status.contextWindow)}`;
  screen.text(2, statusY, truncate(meterText, Math.floor(width / 2)), { fg: "leaf", bg: "canvas" }, Math.floor(width / 2));
  const parts: string[] = [];
  if (state.status.git) parts.push(`${state.status.git.branch}${state.status.git.dirty ? "*" : ""}`);
  const shortId = state.status.sessionId.includes("-") ? state.status.sessionId.split("-").pop()! : state.status.sessionId.slice(0, 4);
  if (shortId !== "") parts.push(`session ${shortId}`);
  const stateWord = state.status.state === "running" && state.status.detail ? `running ${state.status.detail}` : state.status.state;
  parts.push(stateWord);
  const metaText = truncate(parts.join(" · "), Math.floor(width / 2));
  const stateColor = state.status.state === "thinking" || state.status.state === "running" ? "tool" : state.status.state === "waiting" ? "yellow" : state.status.state === "stopped" ? "error" : "success";
  const metaX = width - displayWidth(metaText) - 2;
  screen.text(metaX, statusY, metaText, { fg: "muted", bg: "canvas" });
  const wordX = metaX + displayWidth(metaText) - displayWidth(stateWord);
  screen.text(wordX, statusY, stateWord, { fg: stateColor, bg: "canvas", bold: true }, displayWidth(stateWord));

  if (state.overlay) drawOverlay(screen, state);

  const caretRow = composerY + 1 + (layout.cursorRow - topRow);
  const caretX = 4 + layout.cursorCol;
  const showCursor = !state.overlay && !state.approval && !busy;
  return { composerY, caretY: caretRow, caretX, showCursor };
}
