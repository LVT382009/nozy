export function displayWidth(text: string): number {
  return Bun.stringWidth(text);
}

export function truncate(text: string, maxWidth: number, ellipsis = "…"): string {
  if (maxWidth <= 0) return "";
  if (displayWidth(text) <= maxWidth) return text;
  const ellipsisWidth = displayWidth(ellipsis);
  if (ellipsisWidth >= maxWidth) {
    return sliceByWidth(text, maxWidth);
  }
  return sliceByWidth(text, maxWidth - ellipsisWidth) + ellipsis;
}

export function sliceByWidth(text: string, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  let out = "";
  let used = 0;
  for (const ch of Array.from(text)) {
    const w = displayWidth(ch);
    if (used + w > maxWidth) break;
    out += ch;
    used += w;
  }
  return out;
}

export function padEnd(text: string, width: number, fill = " "): string {
  const gap = width - displayWidth(text);
  return gap > 0 ? text + fill.repeat(gap) : text;
}

export function padStart(text: string, width: number, fill = " "): string {
  const gap = width - displayWidth(text);
  return gap > 0 ? fill.repeat(gap) + text : text;
}

export function wrapText(text: string, maxWidth: number): string[] {
  if (maxWidth <= 0) return [];
  const lines: string[] = [];
  for (const rawLine of text.split("\n")) {
    if (rawLine === "") {
      lines.push("");
      continue;
    }
    const expanded = rawLine.replace(/\t/g, "  ");
    const words = expanded.split(" ");
    let line = "";
    let lineWidth = 0;
    for (const word of words) {
      if (word === "") continue;
      const wordWidth = displayWidth(word);
      const gap = lineWidth > 0 ? 1 : 0;
      if (lineWidth + gap + wordWidth <= maxWidth) {
        line += (gap === 1 ? " " : "") + word;
        lineWidth += gap + wordWidth;
        continue;
      }
      if (lineWidth > 0) {
        lines.push(line);
        line = "";
        lineWidth = 0;
      }
      if (wordWidth <= maxWidth) {
        line = word;
        lineWidth = wordWidth;
        continue;
      }
      // Word is wider than the line: split it by cell width.
      let chunk = "";
      let chunkWidth = 0;
      for (const ch of Array.from(word)) {
        const w = Math.max(1, displayWidth(ch));
        if (chunkWidth + w > maxWidth && chunk !== "") {
          lines.push(chunk);
          chunk = "";
          chunkWidth = 0;
        }
        chunk += ch;
        chunkWidth += w;
      }
      line = chunk;
      lineWidth = chunkWidth;
    }
    lines.push(line);
  }
  return lines;
}
