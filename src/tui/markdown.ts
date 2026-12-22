import type { Style } from "./theme.ts";
import { displayWidth } from "./text.ts";

export interface StyledSpan {
  text: string;
  style: Style;
}

export interface MdLine {
  spans: StyledSpan[];
}

const BASE: Style = {};
const BOLD: Style = { bold: true };
const ITALIC: Style = { italic: true };
const CODE: Style = { fg: "tool", bg: "highlight" };
const LINK: Style = { fg: "info", underline: true };

/** Split inline Markdown into styled spans. Unknown syntax stays plain text. */
export function parseInline(text: string, base: Style = BASE): StyledSpan[] {
  const spans: StyledSpan[] = [];
  let buffer = "";
  const flush = (): void => {
    if (buffer !== "") {
      spans.push({ text: buffer, style: base });
      buffer = "";
    }
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    // Inline code
    if (rest.startsWith("`")) {
      const end = rest.indexOf("`", 1);
      if (end > 1) {
        flush();
        spans.push({ text: rest.slice(1, end), style: { ...base, ...CODE } });
        i += end + 1;
        continue;
      }
    }
    // Link: [label](url)
    if (rest.startsWith("[")) {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
      if (link) {
        flush();
        spans.push({ text: link[1]!, style: { ...base, ...LINK } });
        const url = link[2]!;
        if (url !== link[1]) spans.push({ text: ` (${url})`, style: { fg: "muted" } });
        i += link[0].length;
        continue;
      }
    }
    if (rest.startsWith("**")) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        spans.push({ text: text.slice(i + 2, end), style: { ...base, bold: true } });
        i = end + 2;
        continue;
      }
    }
    if (rest.startsWith("__")) {
      const end = text.indexOf("__", i + 2);
      if (end > i + 2) {
        flush();
        spans.push({ text: text.slice(i + 2, end), style: { ...base, bold: true } });
        i = end + 2;
        continue;
      }
    }
    if ((rest.startsWith("*") && !rest.startsWith("**")) || (rest.startsWith("_") && !rest.startsWith("__") && /[A-Za-z0-9]/.test(text[i - 1] ?? "") === false)) {
      const marker = rest[0]!;
      const end = text.indexOf(marker, i + 1);
      if (end > i + 1 && !/\s/.test(text[i + 1] ?? " ")) {
        flush();
        spans.push({ text: text.slice(i + 1, end), style: { ...base, italic: true } });
        i = end + 1;
        continue;
      }
    }
    buffer += text[i]!;
    i += 1;
  }
  flush();
  return spans;
}

interface Unit {
  spans: StyledSpan[];
  width: number;
  space: boolean;
}

function tokenize(spans: StyledSpan[]): Unit[] {
  const units: Unit[] = [];
  for (const span of spans) {
    const parts = span.text.split(/(\s+)/);
    for (const part of parts) {
      if (part === "") continue;
      const space = /^\s+$/.test(part);
      if (space) {
        if (units.length > 0 && !units[units.length - 1]!.space) units.push({ spans: [], width: 1, space: true });
      } else {
        units.push({ spans: [{ text: part, style: span.style }], width: displayWidth(part), space: false });
      }
    }
  }
  return units;
}

function breakLongUnit(unit: Unit, maxWidth: number): Unit[] {
  const pieces: Unit[] = [];
  let current: StyledSpan[] = [];
  let width = 0;
  for (const span of unit.spans) {
    let chunk = "";
    for (const ch of Array.from(span.text)) {
      const w = Math.max(1, displayWidth(ch));
      if (width + w > maxWidth && width > 0) {
        if (chunk !== "") current.push({ text: chunk, style: span.style });
        pieces.push({ spans: current, width, space: false });
        current = [];
        chunk = "";
        width = 0;
      }
      chunk += ch;
      width += w;
    }
    if (chunk !== "") current.push({ text: chunk, style: span.style });
  }
  if (current.length > 0) pieces.push({ spans: current, width, space: false });
  return pieces;
}

/** Wrap styled spans to a width, with a different prefix for the first and later lines. */
export function wrapSpans(
  spans: StyledSpan[],
  width: number,
  prefixFirst: StyledSpan[] = [],
  prefixRest: StyledSpan[] = prefixFirst,
): StyledSpan[][] {
  const lines: StyledSpan[][] = [];
  const firstWidth = prefixFirst.reduce((sum, s) => sum + displayWidth(s.text), 0);
  const restWidth = prefixRest.reduce((sum, s) => sum + displayWidth(s.text), 0);
  let current: StyledSpan[] = [...prefixFirst];
  let lineWidth = firstWidth;
  let avail = Math.max(1, width - firstWidth);
  let hasContent = false;

  const newLine = (): void => {
    lines.push(current);
    current = [...prefixRest];
    lineWidth = restWidth;
    avail = Math.max(1, width - restWidth);
    hasContent = false;
  };
  const append = (pieceSpans: StyledSpan[]): void => {
    for (const piece of pieceSpans) {
      if (piece.text === "") continue;
      const last = current[current.length - 1];
      if (last && last.style === piece.style) last.text += piece.text;
      else current.push({ ...piece });
    }
  };

  for (const raw of tokenize(spans)) {
    if (raw.space) {
      if (hasContent && lineWidth + 1 <= (lines.length === 0 ? width : width)) {
        // A space only stays if the next word fits; mark it and drop it at wrap time.
        const last = current[current.length - 1];
        if (last && last.style === BASE) last.text += " ";
        else current.push({ text: " ", style: BASE });
        lineWidth += 1;
      }
      continue;
    }
    const unitWidth = raw.width;
    const used = lineWidth - (lines.length === 0 ? firstWidth : restWidth);
    if (used > 0 && lineWidth + unitWidth > (lines.length === 0 ? width : width)) {
      trimTrailingSpace(current);
      newLine();
    }
    if (unitWidth > avail) {
      const pieces = breakLongUnit(raw, avail);
      for (let p = 0; p < pieces.length; p++) {
        if (p > 0) newLine();
        append(pieces[p]!.spans);
        lineWidth += pieces[p]!.width;
        hasContent = true;
      }
    } else {
      append(raw.spans);
      lineWidth += unitWidth;
      hasContent = true;
    }
  }
  trimTrailingSpace(current);
  if (hasContent || lines.length === 0) lines.push(current);
  return lines;
}

function trimTrailingSpace(spans: StyledSpan[]): void {
  while (spans.length > 0) {
    const last = spans[spans.length - 1]!;
    const trimmed = last.text.replace(/ +$/, "");
    if (trimmed === last.text) break;
    if (trimmed === "") spans.pop();
    else {
      spans[spans.length - 1] = { text: trimmed, style: last.style };
      break;
    }
  }
}

function padToWidth(spans: StyledSpan[], width: number, style: Style): StyledSpan[] {
  const used = spans.reduce((sum, s) => sum + displayWidth(s.text), 0);
  if (used >= width) return spans;
  return [...spans, { text: " ".repeat(width - used), style }];
}

/**
 * Render Markdown into styled lines. Every line fits within `width` columns.
 * Supports headings, paragraphs, bold, italic, inline code, fenced code blocks,
 * lists, blockquotes, links, and horizontal rules. Unknown syntax stays plain text.
 */
export function renderMarkdown(source: string, width: number): MdLine[] {
  const out: MdLine[] = [];
  const w = Math.max(4, width);
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  let paragraph: string[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    const joined = paragraph.join(" ").trim();
    paragraph = [];
    if (joined === "") return;
    for (const spans of wrapSpans(parseInline(joined), w)) out.push({ spans });
  };

  while (i < lines.length) {
    const line = lines[i]!;

    // Fenced code block
    const fence = /^\s*```([^\s`]*)\s*$/.exec(line);
    if (fence) {
      flushParagraph();
      const lang = fence[1] ?? "";
      if (lang !== "") {
        const tag = ` ${lang} `;
        out.push({ spans: padToWidth([{ text: tag, style: { fg: "muted", bg: "panelAlt", italic: true } }], w, { bg: "panelAlt" }) });
      }
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) {
        const codeLine = lines[i]!.replace(/\t/g, "  ");
        for (const piece of wrapCodeLine(codeLine, w)) {
          out.push({ spans: padToWidth([{ text: piece, style: { fg: "text", bg: "panelAlt" } }], w, { bg: "panelAlt" }) });
        }
        i += 1;
      }
      i += 1; // closing fence (or end)
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph();
      out.push({ spans: [{ text: "─".repeat(Math.min(w, 40)), style: { fg: "border" } }] });
      i += 1;
      continue;
    }

    // Heading
    const heading = /^\s*(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      const level = heading[1]!.length;
      const style: Style = level <= 2 ? { fg: "brand", bold: true } : { bold: true };
      const text = heading[2]!.replace(/\s+#+\s*$/, "");
      for (const spans of wrapSpans(parseInline(text, style), w)) out.push({ spans });
      i += 1;
      continue;
    }

    // Blockquote
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      flushParagraph();
      const prefix: StyledSpan[] = [{ text: "│ ", style: { fg: "border" } }];
      const wrapped = wrapSpans(parseInline(quote[1]!, { italic: true, fg: "text" }), w, prefix, prefix);
      for (const spans of wrapped) out.push({ spans });
      i += 1;
      continue;
    }

    // List item
    const bullet = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      const indent = " ".repeat(Math.min(bullet[1]!.length, 8));
      const marker = bullet[2]!;
      const isNumber = /\d/.test(marker);
      const prefixText = `${indent}${isNumber ? marker : "•"} `;
      const prefix: StyledSpan[] = [{ text: prefixText, style: { fg: "brand", bold: true } }];
      const hang: StyledSpan[] = [{ text: " ".repeat(displayWidth(prefixText)), style: BASE }];
      const wrapped = wrapSpans(parseInline(bullet[3]!), w, prefix, hang);
      for (const spans of wrapped) out.push({ spans });
      i += 1;
      continue;
    }

    // Blank line ends a paragraph
    if (line.trim() === "") {
      flushParagraph();
      i += 1;
      continue;
    }

    paragraph.push(line.trim());
    i += 1;
  }
  flushParagraph();
  if (out.length === 0) out.push({ spans: [{ text: "", style: BASE }] });
  return out;
}

function wrapCodeLine(line: string, width: number): string[] {
  if (line === "") return [""];
  const out: string[] = [];
  let current = "";
  let used = 0;
  for (const ch of Array.from(line)) {
    const cw = Math.max(1, displayWidth(ch));
    if (used + cw > width && current !== "") {
      out.push(current);
      current = "";
      used = 0;
    }
    current += ch;
    used += cw;
  }
  out.push(current);
  return out;
}

export function spansToText(spans: StyledSpan[]): string {
  return spans.map((s) => s.text).join("");
}

export { BOLD, ITALIC };
