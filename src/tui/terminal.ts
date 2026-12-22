export type KeyName =
  | "char"
  | "paste"
  | "up"
  | "down"
  | "left"
  | "right"
  | "home"
  | "end"
  | "pageup"
  | "pagedown"
  | "delete"
  | "backspace"
  | "enter"
  | "newline"
  | "tab"
  | "shift-tab"
  | "escape"
  | "ctrl-a"
  | "ctrl-b"
  | "ctrl-c"
  | "ctrl-d"
  | "ctrl-e"
  | "ctrl-f"
  | "ctrl-k"
  | "ctrl-l"
  | "ctrl-n"
  | "ctrl-o"
  | "ctrl-p"
  | "ctrl-u"
  | "ctrl-w"
  | "unknown";

export interface Key {
  name: KeyName;
  text?: string;
}

const CSI_LETTERS: Record<string, KeyName> = {
  A: "up",
  B: "down",
  C: "right",
  D: "left",
  H: "home",
  F: "end",
  Z: "shift-tab",
};

const CSI_TILDE: Record<string, KeyName> = {
  "1": "home",
  "3": "delete",
  "4": "end",
  "5": "pageup",
  "6": "pagedown",
  "7": "home",
  "8": "end",
};

const CONTROLS: Record<string, KeyName> = {
  "\r": "enter",
  "\n": "newline",
  "\t": "tab",
  "\x7f": "backspace",
  "\b": "backspace",
  "\x01": "ctrl-a",
  "\x02": "ctrl-b",
  "\x03": "ctrl-c",
  "\x04": "ctrl-d",
  "\x05": "ctrl-e",
  "\x0c": "ctrl-l",
  "\x0e": "ctrl-n",
  "\x0f": "ctrl-o",
  "\x10": "ctrl-p",
  "\x06": "ctrl-f",
  "\x0b": "ctrl-k",
  "\x15": "ctrl-u",
  "\x17": "ctrl-w",
};

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

/** Parse terminal input bytes into keys. Safe with split escape sequences and bracketed paste. */
export class KeyParser {
  private buffer = "";
  private decoder = new TextDecoder();

  feed(data: string | Uint8Array): Key[] {
    this.buffer += typeof data === "string" ? data : this.decoder.decode(data, { stream: true });
    const keys: Key[] = [];
    while (this.buffer.length > 0) {
      const key = this.parseOne();
      if (!key) break;
      keys.push(key);
    }
    return keys;
  }

  private parseOne(): Key | undefined {
    const buf = this.buffer;
    // Bracketed paste
    if (buf.startsWith(PASTE_START)) {
      const end = buf.indexOf(PASTE_END, PASTE_START.length);
      if (end === -1) return undefined; // wait for the rest of the paste
      const text = buf.slice(PASTE_START.length, end);
      this.buffer = buf.slice(end + PASTE_END.length);
      return { name: "paste", text };
    }
    // A lone ESC is the Esc key. Longer prefixes of the paste marker wait for more bytes.
    if (buf.length > 1 && PASTE_START.startsWith(buf)) return undefined;

    if (buf.startsWith("\x1b")) {
      if (buf.length === 1) {
        this.buffer = "";
        return { name: "escape" };
      }
      if (buf.startsWith("\x1b[")) {
        // CSI: ESC [ params final
        const match = /^\x1b\[([0-9;?]*)([A-Za-z~])/.exec(buf);
        if (!match) {
          // Could still be an incomplete sequence.
          if (/^\x1b\[[0-9;?]*$/.test(buf)) return undefined;
          this.buffer = buf.slice(2);
          return { name: "unknown" };
        }
        const params = match[1] ?? "";
        const final = match[2] ?? "";
        this.buffer = buf.slice(match[0].length);
        if (final === "~") {
          return { name: CSI_TILDE[params] ?? "unknown" };
        }
        if (final === "A" || final === "B" || final === "C" || final === "D" || final === "H" || final === "F" || final === "Z") {
          // Modified arrows (e.g. CSI 1;5A): ignore modifiers for v0.1.
          return { name: CSI_LETTERS[final]! };
        }
        return { name: "unknown" };
      }
      if (buf.startsWith("\x1bO")) {
        if (buf.length === 2) return undefined;
        const final = buf[2]!;
        this.buffer = buf.slice(3);
        if (final === "H") return { name: "home" };
        if (final === "F") return { name: "end" };
        if (final === "A") return { name: "up" };
        if (final === "B") return { name: "down" };
        if (final === "C") return { name: "right" };
        if (final === "D") return { name: "left" };
        return { name: "unknown" };
      }
      // Alt+key or unknown escape: drop the ESC and let the next chars parse normally.
      this.buffer = buf.slice(1);
      return { name: "escape" };
    }

    const ch = buf[0]!;
    const control = CONTROLS[ch];
    if (control) {
      this.buffer = buf.slice(1);
      return { name: control };
    }
    const code = buf.charCodeAt(0);
    if (code < 0x20) {
      this.buffer = buf.slice(1);
      return { name: "unknown" };
    }
    // One full code point.
    const cp = buf.codePointAt(0)!;
    const len = cp > 0xffff ? 2 : 1;
    this.buffer = buf.slice(len);
    return { name: "char", text: buf.slice(0, len) };
  }

  /** True when the buffer holds a partial sequence that is still waiting. */
  hasPending(): boolean {
    return this.buffer.length > 0;
  }
}

const ENTER_ALT = "\x1b[?1049h";
const LEAVE_ALT = "\x1b[?1049l";
const PASTE_ON = "\x1b[?2004h";
const PASTE_OFF = "\x1b[?2004l";
const CURSOR_HIDE = "\x1b[?25l";
const CURSOR_SHOW = "\x1b[?25h";
const CLEAR_HOME = "\x1b[2J\x1b[H";

/** Raw-mode terminal driver: alternate screen, keys, resize, and a safe restore. */
export class Terminal {
  private parser = new KeyParser();
  private active = false;
  private dataHandler: ((chunk: Buffer | string) => void) | undefined;
  private resizeHandler: (() => void) | undefined;
  private exitHandler: (() => void) | undefined;

  enter(): void {
    if (this.active) return;
    this.active = true;
    process.stdout.write(`${ENTER_ALT}${CURSOR_HIDE}${PASTE_ON}${CLEAR_HOME}`);
    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(true);
      } catch {
        // Some terminals refuse raw mode; typing may not work, but the screen still shows.
      }
    }
    process.stdin.resume();
    this.exitHandler = () => this.leave();
    process.on("exit", this.exitHandler);
  }

  leave(): void {
    if (!this.active) return;
    this.active = false;
    if (this.dataHandler) process.stdin.off("data", this.dataHandler);
    if (this.resizeHandler) process.stdout.off("resize", this.resizeHandler);
    if (this.exitHandler) process.off("exit", this.exitHandler);
    try {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
    } catch {
      // Ignore.
    }
    process.stdin.pause();
    process.stdout.write(`${PASTE_OFF}${CURSOR_SHOW}\x1b[0m${LEAVE_ALT}`);
  }

  write(data: string): void {
    if (data !== "") process.stdout.write(data);
  }

  onKey(handler: (key: Key) => void): void {
    this.dataHandler = (chunk: Buffer | string) => {
      const data = typeof chunk === "string" ? chunk : new Uint8Array(chunk);
      for (const key of this.parser.feed(data)) handler(key);
    };
    process.stdin.on("data", this.dataHandler);
  }

  onResize(handler: () => void): void {
    this.resizeHandler = handler;
    process.stdout.on("resize", handler);
  }

  size(): { width: number; height: number } {
    const width = typeof process.stdout.columns === "number" && process.stdout.columns > 0 ? process.stdout.columns : 80;
    const height = typeof process.stdout.rows === "number" && process.stdout.rows > 0 ? process.stdout.rows : 24;
    return { width, height };
  }

  get isActive(): boolean {
    return this.active;
  }
}
