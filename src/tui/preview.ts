import { Screen } from "./screen.ts";
import { detectColorMode, theme } from "./theme.ts";
import { padEnd, truncate } from "./text.ts";

/** Draw the M0 design-proof frame: header, transcript, tool card, composer, status. */
export function drawPreview(screen: Screen): void {
  const { palette } = screen;
  const width = screen.width;
  const height = screen.height;

  screen.clear({ bg: "canvas" });
  screen.fill(0, 0, width, height, " ", { bg: "canvas" });

  // Header card
  const header = { x: 0, y: 0, w: width, h: 3 };
  screen.box(header.x, header.y, header.w, header.h, { fg: "border", bg: "panel" }, { bg: "panel" });
  const left = "◆ NOZY";
  const folder = "nozy";
  const right = "build · claude-sonnet-5-5";
  screen.text(2, 1, left, { fg: "brand", bg: "panel", bold: true });
  screen.text(2 + Bun.stringWidth(left) + 2, 1, truncate(folder, Math.max(0, width - 30)), {
    fg: "muted",
    bg: "panel",
  });
  const rightText = truncate(right, Math.max(0, width - 4));
  screen.text(width - Bun.stringWidth(rightText) - 2, 1, rightText, { fg: "info", bg: "panel" });

  // Transcript
  const youX = 2;
  const railX = youX;
  let y = 5;
  if (y < height - 5) {
    screen.text(youX + 2, y, "YOU", { fg: "info", bold: true });
    screen.text(railX, y + 1, "│", { fg: "info" });
    screen.text(youX + 2, y + 1, truncate("add a retry to the fetch helper", width - 6), { fg: "text" });
    y += 3;
  }
  if (y < height - 5) {
    screen.text(youX + 2, y, "NOZY", { fg: "brand", bold: true });
    screen.text(youX + 2, y + 1, truncate("I will read the provider file first.", width - 6), { fg: "text" });
    y += 3;
  }
  if (y < height - 4) {
    screen.text(youX + 2, y, "●", { fg: "success" });
    screen.text(youX + 4, y, "read", { fg: "tool", bold: true });
    screen.text(youX + 12, y, truncate("src/providers/openai.ts", width - 36), { fg: "text" });
    screen.text(width - 24, y, "done  4ms", { fg: "muted" });
    screen.text(youX + 2, y + 1, "└", { fg: "muted" });
    screen.text(youX + 4, y + 1, "Ctrl+O to open output", { fg: "muted", dim: true });
  }

  // Composer
  const composerH = 3;
  const composerY = Math.max(0, height - composerH - 2);
  screen.box(0, composerY, width, composerH, { fg: "borderFocus", bg: "panel" }, { bg: "panel" });
  const placeholder = truncate("Ask Nozy to build, fix, or explain…", width - 6);
  screen.text(2, composerY + 1, "›", { fg: "brand", bg: "panel", bold: true });
  screen.text(4, composerY + 1, placeholder, { fg: "muted", bg: "panel" });

  // Hint row and status row
  const hintY = height - 2;
  const hint = truncate("Enter send  ·  Tab plan  ·  Ctrl+O tools  ·  / commands", width - 2);
  screen.text(2, hintY, hint, { fg: "muted", dim: true });

  const statusY = height - 1;
  const meter = "ctx ▰▰▰▱▱▱▱▱ 12.4k / 200k";
  const meta = "main* · session 7f2a · idle";
  screen.text(2, statusY, truncate(meter, width - 4), { fg: "leaf" });
  const metaText = truncate(meta, Math.max(0, width - Bun.stringWidth(meter) - 6));
  screen.text(width - Bun.stringWidth(metaText) - 2, statusY, metaText, { fg: "muted" });

  void padEnd;
}

export function buildPreviewFrame(width = 80, height = 24): Screen {
  const screen = new Screen(width, height, { palette: theme.palette, mode: detectColorMode() });
  drawPreview(screen);
  return screen;
}

if (import.meta.main) {
  const width = Number(process.env.NOZY_PREVIEW_WIDTH ?? 80);
  const height = Number(process.env.NOZY_PREVIEW_HEIGHT ?? 24);
  const screen = buildPreviewFrame(width, height);
  process.stdout.write(screen.renderPlain() + "\n");
}
