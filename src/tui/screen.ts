import { detectColorMode, sgr, styleKey, theme, type ColorMode, type Palette, type Style, type Theme } from "./theme.ts";
import { displayWidth } from "./text.ts";

interface Cell {
  ch: string;
  style: Style;
  continuation: boolean;
}

const BLANK: Style = {};

export interface ScreenOptions {
  palette?: Palette;
  mode?: ColorMode;
  syncOutput?: boolean;
}

export class Screen {
  readonly width: number;
  readonly height: number;
  readonly palette: Palette;
  readonly mode: ColorMode;
  syncOutput: boolean;

  private front: Cell[][];
  private back: Cell[][];
  private dirty = true;

  constructor(width: number, height: number, options: ScreenOptions = {}) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.palette = options.palette ?? theme.palette;
    this.mode = options.mode ?? detectColorMode();
    this.syncOutput = options.syncOutput ?? true;
    this.front = this.makeGrid();
    this.back = this.makeGrid();
  }

  private makeGrid(): Cell[][] {
    const grid: Cell[][] = [];
    for (let y = 0; y < this.height; y++) {
      const row: Cell[] = [];
      for (let x = 0; x < this.width; x++) {
        row.push({ ch: " ", style: BLANK, continuation: false });
      }
      grid.push(row);
    }
    return grid;
  }

  clear(style: Style = {}): void {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        this.back[y]![x] = { ch: " ", style, continuation: false };
      }
    }
    void BLANK;
  }

  private put(x: number, y: number, ch: string, style: Style, continuation: boolean): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    this.back[y]![x] = { ch, style, continuation };
  }

  set(x: number, y: number, ch: string, style: Style = {}): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    const w = Math.max(1, displayWidth(ch));
    const existing = this.back[y]![x];
    if (existing?.continuation && x > 0) {
      this.back[y]![x - 1] = { ch: " ", style: this.back[y]![x - 1]!.style, continuation: false };
    }
    this.put(x, y, ch, style, false);
    for (let i = 1; i < w; i++) {
      if (x + i < this.width) {
        if (this.back[y]![x + i]?.ch !== " " && !this.back[y]![x + i]!.continuation) {
          // Overwriting the first half of a wide char: clear its tail too.
          const tail = x + i + 1;
          if (tail < this.width && this.back[y]![tail]?.continuation) {
            this.back[y]![tail] = { ch: " ", style: this.back[y]![tail]!.style, continuation: false };
          }
        }
        this.put(x + i, y, "", style, true);
      }
    }
  }

  text(x: number, y: number, text: string, style: Style = {}, maxWidth?: number): number {
    if (y < 0 || y >= this.height) return 0;
    const limit = maxWidth === undefined ? this.width - x : Math.min(maxWidth, this.width - x);
    if (limit <= 0) return 0;
    let col = x;
    let used = 0;
    for (const ch of Array.from(text)) {
      const w = Math.max(1, displayWidth(ch));
      if (used + w > limit) break;
      this.set(col, y, ch, style);
      col += w;
      used += w;
    }
    return used;
  }

  fill(x: number, y: number, w: number, h: number, ch = " ", style: Style = {}): void {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) {
        this.set(col, row, ch, style);
      }
    }
  }

  box(x: number, y: number, w: number, h: number, style: Style = {}, fillStyle: Style = style): void {
    if (w < 2 || h < 2) return;
    this.fill(x, y, w, h, " ", fillStyle);
    this.text(x, y, "╭" + "─".repeat(w - 2) + "╮", style, w);
    this.text(x, y + h - 1, "╰" + "─".repeat(w - 2) + "╯", style, w);
    for (let row = 1; row < h - 1; row++) {
      this.text(x, y + row, "│", style, 1);
      this.text(x + w - 1, y + row, "│", style, 1);
    }
  }

  snapshot(): string[] {
    return this.back.map((row) => row.map((cell) => (cell.continuation ? "" : cell.ch)).join(""));
  }

  private cellKey(cell: Cell): string {
    return `${cell.ch}\u0000${cell.continuation ? "1" : "0"}\u0000${styleKey(cell.style)}`;
  }

  private rowChanged(y: number): boolean {
    if (this.dirty) return true;
    for (let x = 0; x < this.width; x++) {
      if (this.cellKey(this.front[y]![x]!) !== this.cellKey(this.back[y]![x]!)) return true;
    }
    return false;
  }

  private renderRow(y: number): string {
    const row = this.back[y]!;
    let out = "";
    let currentStyle = "";
    let ansi = "";
    for (let x = 0; x < this.width; x++) {
      const cell = row[x]!;
      if (cell.continuation) continue;
      const key = styleKey(cell.style);
      if (key !== currentStyle) {
        ansi = sgr(cell.style, this.palette, this.mode);
        out += ansi === "" && currentStyle !== "" ? "\x1b[0m" : ansi;
        currentStyle = key;
      }
      out += cell.ch;
    }
    if (currentStyle !== "") out += "\x1b[0m";
    return out;
  }

  /**
   * Build the terminal output for cells that changed since the last render.
   * Returns an empty string when every cell is the same.
   */
  render(): string {
    const changed: number[] = [];
    for (let y = 0; y < this.height; y++) {
      if (this.rowChanged(y)) changed.push(y);
    }
    if (changed.length === 0) {
      this.dirty = false;
      return "";
    }

    let out = "";
    if (this.syncOutput && this.mode !== "mono") out += "\x1b[?2026h";
    for (const y of changed) {
      out += `\x1b[${y + 1};1H`;
      out += this.renderRow(y);
    }
    if (this.syncOutput && this.mode !== "mono") out += "\x1b[?2026l";

    this.front = this.back.map((row) => row.map((cell) => ({ ...cell, style: { ...cell.style } })));
    this.dirty = false;
    return out;
  }

  invalidate(): void {
    this.dirty = true;
  }

  /** Plain-text frame for a human to look at in a terminal. */
  renderPlain(): string {
    return this.snapshot().join("\n");
  }
}
