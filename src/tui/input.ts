import { displayWidth } from "./text.ts";

export interface ComposerLine {
  text: string;
  startOffset: number;
  endOffset: number;
}

export interface ComposerLayout {
  lines: ComposerLine[];
  cursorRow: number;
  cursorCol: number;
  totalLines: number;
}

/** Multi-line text editor with history, used by the composer. */
export class Composer {
  text = "";
  cursor = 0;
  history: string[] = [];
  historyIndex = -1;
  draft = "";

  setText(text: string): void {
    this.text = text.replace(/\r\n?/g, "\n");
    this.cursor = this.text.length;
    this.historyIndex = -1;
  }

  clear(): void {
    this.text = "";
    this.cursor = 0;
    this.historyIndex = -1;
    this.draft = "";
  }

  isEmpty(): boolean {
    return this.text.trim() === "";
  }

  private resetHistory(): void {
    if (this.historyIndex !== -1) {
      this.historyIndex = -1;
      this.draft = "";
    }
  }

  insert(input: string): void {
    const clean = input.replace(/\r\n?/g, "\n");
    this.text = this.text.slice(0, this.cursor) + clean + this.text.slice(this.cursor);
    this.cursor += clean.length;
    this.resetHistory();
  }

  private prevIndex(index: number): number {
    if (index <= 0) return 0;
    const code = this.text.charCodeAt(index - 1);
    if (code >= 0xdc00 && code <= 0xdfff && index >= 2) {
      const lead = this.text.charCodeAt(index - 2);
      if (lead >= 0xd800 && lead <= 0xdbff) return index - 2;
    }
    return index - 1;
  }

  private nextIndex(index: number): number {
    if (index >= this.text.length) return this.text.length;
    const code = this.text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < this.text.length) return index + 2;
    return index + 1;
  }

  backspace(): void {
    if (this.cursor === 0) return;
    const prev = this.prevIndex(this.cursor);
    this.text = this.text.slice(0, prev) + this.text.slice(this.cursor);
    this.cursor = prev;
    this.resetHistory();
  }

  delete(): void {
    if (this.cursor >= this.text.length) return;
    const next = this.nextIndex(this.cursor);
    this.text = this.text.slice(0, this.cursor) + this.text.slice(next);
    this.resetHistory();
  }

  moveLeft(): void {
    this.cursor = this.prevIndex(this.cursor);
  }

  moveRight(): void {
    this.cursor = this.nextIndex(this.cursor);
  }

  lineBounds(): { start: number; end: number } {
    const start = this.text.lastIndexOf("\n", this.cursor - 1) + 1;
    const nl = this.text.indexOf("\n", this.cursor);
    const end = nl === -1 ? this.text.length : nl;
    return { start, end };
  }

  moveHome(): void {
    this.cursor = this.lineBounds().start;
  }

  moveEnd(): void {
    this.cursor = this.lineBounds().end;
  }

  moveUp(): void {
    this.moveVertical(-1);
  }

  moveDown(): void {
    this.moveVertical(1);
  }

  private moveVertical(direction: -1 | 1): void {
    const { start } = this.lineBounds();
    const col = this.cursor - start;
    if (direction === -1) {
      if (start === 0) return;
      const prevEnd = start - 1;
      const prevStart = this.text.lastIndexOf("\n", prevEnd - 1) + 1;
      this.cursor = Math.min(prevStart + col, prevEnd);
    } else {
      const { end } = this.lineBounds();
      if (end >= this.text.length) return;
      const nextStart = end + 1;
      const nextNl = this.text.indexOf("\n", nextStart);
      const nextEnd = nextNl === -1 ? this.text.length : nextNl;
      this.cursor = Math.min(nextStart + col, nextEnd);
    }
  }

  deleteWordBackward(): void {
    if (this.cursor === 0) return;
    let end = this.cursor;
    while (end > 0 && /\s/.test(this.text[end - 1]!)) end -= 1;
    let start = end;
    while (start > 0 && !/\s/.test(this.text[start - 1]!)) start -= 1;
    if (start === this.cursor) start = this.prevIndex(this.cursor);
    this.text = this.text.slice(0, start) + this.text.slice(this.cursor);
    this.cursor = start;
    this.resetHistory();
  }

  killToEnd(): void {
    const { end } = this.lineBounds();
    if (end === this.cursor) {
      // At the end of a line: remove the newline.
      if (this.cursor < this.text.length) {
        this.text = this.text.slice(0, this.cursor) + this.text.slice(this.cursor + 1);
        this.resetHistory();
      }
      return;
    }
    this.text = this.text.slice(0, this.cursor) + this.text.slice(end);
    this.resetHistory();
  }

  killToStart(): void {
    const { start } = this.lineBounds();
    this.text = this.text.slice(0, start) + this.text.slice(this.cursor);
    this.cursor = start;
    this.resetHistory();
  }

  historyPrev(): void {
    if (this.history.length === 0) return;
    if (this.historyIndex === -1) {
      this.draft = this.text;
      this.historyIndex = this.history.length - 1;
    } else if (this.historyIndex > 0) {
      this.historyIndex -= 1;
    } else {
      return;
    }
    this.text = this.history[this.historyIndex] ?? "";
    this.cursor = this.text.length;
  }

  historyNext(): void {
    if (this.historyIndex === -1) return;
    if (this.historyIndex < this.history.length - 1) {
      this.historyIndex += 1;
      this.text = this.history[this.historyIndex] ?? "";
      this.cursor = this.text.length;
    } else {
      this.historyIndex = -1;
      this.text = this.draft;
      this.cursor = this.text.length;
    }
  }

  pushHistory(text: string): void {
    const trimmed = text.trim();
    if (trimmed === "") return;
    if (this.history[this.history.length - 1] !== trimmed) this.history.push(trimmed);
    if (this.history.length > 100) this.history.shift();
    this.historyIndex = -1;
    this.draft = "";
  }

  /** Lay out the text into wrapped visual lines and find the caret cell. */
  layout(width: number): ComposerLayout {
    const w = Math.max(1, width);
    const lines: ComposerLine[] = [];
    let rowChars: Array<{ ch: string; offset: number; w: number }> = [];
    let rowWidth = 0;
    let rowStart = 0;
    let cursorRow = 0;
    let cursorCol = 0;
    let cursorSet = false;

    const endRow = (endOffset: number): void => {
      lines.push({ text: rowChars.map((c) => c.ch).join(""), startOffset: rowStart, endOffset });
      rowChars = [];
      rowWidth = 0;
    };

    let offset = 0;
    for (const ch of Array.from(this.text)) {
      const len = ch.length;
      if (ch === "\n") {
        if (!cursorSet && this.cursor === offset) {
          cursorRow = lines.length;
          cursorCol = rowWidth;
          cursorSet = true;
        }
        endRow(offset);
        offset += len;
        rowStart = offset;
        continue;
      }
      const cw = Math.max(1, displayWidth(ch));
      if (rowWidth + cw > w && rowChars.length > 0) {
        endRow(offset);
        rowStart = offset;
      }
      if (!cursorSet && this.cursor === offset) {
        cursorRow = lines.length;
        cursorCol = rowWidth;
        cursorSet = true;
      }
      rowChars.push({ ch, offset, w: cw });
      rowWidth += cw;
      offset += len;
    }
    if (!cursorSet) {
      cursorRow = lines.length;
      cursorCol = rowWidth;
    }
    endRow(this.text.length);
    return { lines, cursorRow, cursorCol, totalLines: lines.length };
  }
}
