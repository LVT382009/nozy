import { describe, expect, test } from "bun:test";
import { detectColorMode, hexToRgb, rgbTo256, theme, type Theme } from "../src/tui/theme.ts";
import { displayWidth, padEnd, truncate, wrapText } from "../src/tui/text.ts";
import { Screen } from "../src/tui/screen.ts";
import { buildPreviewFrame } from "../src/tui/preview.ts";

describe("theme", () => {
  test("Nozy Garden has all required palette roles", () => {
    const required = [
      "canvas",
      "panel",
      "panelAlt",
      "border",
      "borderFocus",
      "text",
      "muted",
      "brand",
      "info",
      "tool",
      "success",
      "error",
    ] as const;
    for (const key of required) {
      expect(theme.palette[key]).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    expect(theme.name).toBe("Nozy Garden");
  });

  test("color mode detection respects NO_COLOR and TERM", () => {
    expect(detectColorMode({ NO_COLOR: "1", COLORTERM: "truecolor" })).toBe("mono");
    expect(detectColorMode({ TERM: "dumb" })).toBe("mono");
    expect(detectColorMode({ COLORTERM: "truecolor" })).toBe("truecolor");
    expect(detectColorMode({ TERM: "xterm-256color" })).toBe("256");
  });

  test("hex to rgb and 256-color downgrade", () => {
    expect(hexToRgb("#4E8C3A")).toEqual([78, 140, 58]);
    expect(rgbTo256(0, 0, 0)).toBe(16);
    expect(rgbTo256(255, 255, 255)).toBe(231);
    expect(rgbTo256(128, 128, 128)).toBeGreaterThanOrEqual(232);
  });
});

describe("text layout", () => {
  test("display width counts wide CJK and emoji as two columns", () => {
    expect(displayWidth("abc")).toBe(3);
    expect(displayWidth("花园")).toBe(4);
    expect(displayWidth("🐈")).toBe(2);
  });

  test("truncate never passes the width", () => {
    expect(displayWidth(truncate("a long sentence here", 10))).toBeLessThanOrEqual(10);
    expect(truncate("short", 10)).toBe("short");
    expect(truncate("花园花园花园", 6)).toBe("花园…");
  });

  test("wrapText handles ASCII, CJK, and long words", () => {
    expect(wrapText("the quick brown fox", 9)).toEqual(["the quick", "brown fox"]);
    expect(wrapText("花园花园", 4)).toEqual(["花园", "花园"]);
    expect(wrapText("supercalifragilistic", 6)).toEqual(["superc", "alifra", "gilist", "ic"]);
    for (const line of wrapText("a very long sentence with many words", 5)) {
      expect(displayWidth(line)).toBeLessThanOrEqual(5);
    }
  });

  test("padEnd pads by cell width", () => {
    expect(padEnd("abc", 6)).toBe("abc   ");
    expect(displayWidth(padEnd("花园", 6))).toBe(6);
    expect(padEnd("longtext", 4)).toBe("longtext");
  });
});

describe("screen", () => {
  const mono: Theme = theme;

  test("preview fits 80x24 and contains the main sections", () => {
    const screen = buildPreviewFrame(80, 24);
    const rows = screen.snapshot();
    expect(rows).toHaveLength(24);
    for (const row of rows) {
      expect(displayWidth(row)).toBeLessThanOrEqual(80);
    }
    const text = rows.join("\n");
    expect(text).toContain("◆ NOZY");
    expect(text).toContain("YOU");
    expect(text).toContain("NOZY");
    expect(text).toContain("read");
    expect(text).toContain("src/providers/openai.ts");
    expect(text).toContain("Ask Nozy to build, fix, or explain");
    expect(text).toContain("ctx");
    expect(rows[0]).toContain("╭");
    expect(rows[0]).toContain("╮");
    expect(rows[19]).toContain("╭");
    expect(rows[21]).toContain("╰");
    expect(rows[21]).toContain("╯");
  });

  test("preview also fits smaller 80x20 and wider 130x40", () => {
    for (const [w, h] of [
      [80, 20],
      [130, 40],
    ] as const) {
      const screen = buildPreviewFrame(w, h);
      const rows = screen.snapshot();
      expect(rows).toHaveLength(h);
      for (const row of rows) expect(displayWidth(row)).toBeLessThanOrEqual(w);
      expect(rows.join("\n")).toContain("NOZY");
    }
  });

  test("unchanged frame writes zero cells", () => {
    const screen = new Screen(20, 5, { palette: mono.palette, mode: "mono" });
    screen.text(0, 0, "hello", { fg: "text" });
    const first = screen.render();
    expect(first.length).toBeGreaterThan(0);
    const second = screen.render();
    expect(second).toBe("");
  });

  test("changed cell writes only its row", () => {
    const screen = new Screen(20, 5, { palette: mono.palette, mode: "mono" });
    screen.text(0, 0, "row zero", { fg: "text" });
    screen.text(0, 2, "row two", { fg: "text" });
    screen.render();
    screen.set(0, 2, "R", { fg: "brand", bold: true });
    const out = screen.render();
    expect(out).toContain("\x1b[3;1H");
    expect(out).not.toContain("\x1b[1;1H");
    expect(out).not.toContain("\x1b[5;1H");
  });

  test("truecolor output includes 24-bit color codes, mono has none", () => {
    const color = new Screen(10, 2, { palette: mono.palette, mode: "truecolor" });
    color.text(0, 0, "hi", { fg: "brand", bold: true });
    expect(color.render()).toContain("38;2;78;140;58");

    const plain = new Screen(10, 2, { palette: mono.palette, mode: "mono" });
    plain.text(0, 0, "hi", { fg: "brand", bold: true });
    const out = plain.render();
    expect(out).not.toContain("38;2;");
    expect(out).toContain("1m");
  });
});
