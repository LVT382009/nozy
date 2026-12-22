export type ColorMode = "truecolor" | "256" | "mono";

export interface Palette {
  canvas: string;
  panel: string;
  panelAlt: string;
  border: string;
  borderFocus: string;
  text: string;
  muted: string;
  brand: string;
  info: string;
  tool: string;
  success: string;
  error: string;
  wood: string;
  leaf: string;
  moss: string;
  cream: string;
  pink: string;
  yellow: string;
  blue: string;
  teal: string;
  cat: string;
  highlight: string;
}

export type PaletteKey = keyof Palette;

export interface Theme {
  name: string;
  palette: Palette;
}

/**
 * Nozy Garden — a light, cozy palette drawn from a sunny field:
 * cream paper, grass green, sky blue, sunflower gold, rust scarf,
 * and a soft teal window. A warm page, not a black terminal.
 */
export const garden: Palette = {
  canvas: "#FBF4E4",
  panel: "#F3E7D0",
  panelAlt: "#F8EEDB",
  border: "#D9C4A3",
  borderFocus: "#C99A57",
  text: "#3E3328",
  muted: "#6B5B47",
  brand: "#4E8C3A",
  info: "#2F6FA6",
  tool: "#9A5416",
  success: "#5A9440",
  error: "#B23A24",
  wood: "#B08968",
  leaf: "#6FA84B",
  moss: "#4E7A36",
  cream: "#FFF9EC",
  pink: "#E6A4AE",
  yellow: "#E8A93A",
  blue: "#5B9BD5",
  teal: "#3E9C8F",
  cat: "#FFF9EC",
  highlight: "#FBE7A8",
};

export const theme: Theme = { name: "Nozy Garden", palette: garden };

export function detectColorMode(env: Record<string, string | undefined> = process.env): ColorMode {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return "mono";
  if (env.TERM === "dumb") return "mono";
  const colorterm = env.COLORTERM?.toLowerCase() ?? "";
  if (colorterm === "truecolor" || colorterm === "24bit") return "truecolor";
  if (env.TERM?.includes("256color")) return "256";
  return "256";
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((c) => c + c)
          .join("")
      : value;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return [r, g, b];
}

export function rgbTo256(r: number, g: number, b: number): number {
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  const level = (v: number) => Math.round((v / 255) * 5);
  return 16 + 36 * level(r) + 6 * level(g) + level(b);
}

export function colorCode(hex: string, mode: ColorMode, background = false): string {
  if (mode === "mono") return "";
  const [r, g, b] = hexToRgb(hex);
  if (mode === "truecolor") {
    return `${background ? "48" : "38"};2;${r};${g};${b}`;
  }
  return `${background ? "48" : "38"};5;${rgbTo256(r, g, b)}`;
}

export interface Style {
  fg?: PaletteKey;
  bg?: PaletteKey;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export function styleKey(style: Style): string {
  return [
    style.fg ?? "",
    style.bg ?? "",
    style.bold ? "b" : "",
    style.dim ? "d" : "",
    style.italic ? "i" : "",
    style.underline ? "u" : "",
  ].join("|");
}

export function sgr(style: Style, palette: Palette, mode: ColorMode): string {
  const parts: string[] = [];
  if (style.bold) parts.push("1");
  if (style.dim) parts.push("2");
  if (style.italic) parts.push("3");
  if (style.underline) parts.push("4");
  if (style.fg) {
    const code = colorCode(palette[style.fg], mode, false);
    if (code) parts.push(code);
  }
  if (style.bg) {
    const code = colorCode(palette[style.bg], mode, true);
    if (code) parts.push(code);
  }
  // Reset first so bold or color from the previous cell never leaks into this one.
  return parts.length > 0 ? `\x1b[0;${parts.join(";")}m` : "";
}
