import type { CSSProperties } from "react";
import type { HighlightColor, HighlightStyle } from "../types/models";

export interface HighlightThemeToken {
  swatchHex: string;
  iframeBg: string;
  borderHex: string;
  noteCardBg: string;
  decorationColor: string;
}

export const HIGHLIGHT_THEME: Record<HighlightColor, HighlightThemeToken> = {
  red: {
    swatchHex: "#ff3b30",
    iframeBg: "rgba(255, 59, 48, 0.40)",
    borderHex: "#dc2626",
    noteCardBg: "rgba(255, 59, 48, 0.18)",
    decorationColor: "#ef4444",
  },
  yellow: {
    swatchHex: "#facc15",
    iframeBg: "rgba(250, 204, 21, 0.46)",
    borderHex: "#eab308",
    noteCardBg: "rgba(250, 204, 21, 0.22)",
    decorationColor: "#eab308",
  },
  green: {
    swatchHex: "#22c55e",
    iframeBg: "rgba(34, 197, 94, 0.40)",
    borderHex: "#16a34a",
    noteCardBg: "rgba(34, 197, 94, 0.18)",
    decorationColor: "#22c55e",
  },
  purple: {
    swatchHex: "#a855f7",
    iframeBg: "rgba(168, 85, 247, 0.40)",
    borderHex: "#9333ea",
    noteCardBg: "rgba(168, 85, 247, 0.18)",
    decorationColor: "#a855f7",
  },
  turquoise: {
    swatchHex: "#06b6d4",
    iframeBg: "rgba(6, 182, 212, 0.42)",
    borderHex: "#0891b2",
    noteCardBg: "rgba(6, 182, 212, 0.18)",
    decorationColor: "#06b6d4",
  },
  pink: {
    swatchHex: "#f472b6",
    iframeBg: "rgba(244, 114, 182, 0.42)",
    borderHex: "#db2777",
    noteCardBg: "rgba(244, 114, 182, 0.20)",
    decorationColor: "#ec4899",
  },
  blue: {
    swatchHex: "#38bdf8",
    iframeBg: "rgba(56, 189, 248, 0.42)",
    borderHex: "#0284c7",
    noteCardBg: "rgba(56, 189, 248, 0.20)",
    decorationColor: "#0ea5e9",
  },
};

export const POPUP_SWATCH_COLORS: HighlightColor[] = [
  "red",
  "yellow",
  "green",
  "purple",
  "turquoise",
];

export const HIGHLIGHT_STYLES: HighlightStyle[] = ["solid", "underline", "strikethrough", "wavy"];

export function getHighlightToken(color: string): HighlightThemeToken {
  if (color in HIGHLIGHT_THEME) {
    return HIGHLIGHT_THEME[color as HighlightColor];
  }
  return HIGHLIGHT_THEME.yellow;
}

export function applyHighlightStyleToMark(
  mark: HTMLElement,
  color: HighlightColor | string,
  style: HighlightStyle | string = "solid",
): void {
  const token = getHighlightToken(color);
  mark.style.backgroundColor = "transparent";
  mark.style.textDecoration = "none";
  mark.style.borderBottom = "none";
  mark.style.borderRadius = "3px";
  mark.style.padding = "0 1px";

  switch (style) {
    case "underline":
      mark.style.borderBottom = `2px solid ${token.decorationColor}`;
      mark.style.backgroundColor = token.noteCardBg;
      break;
    case "strikethrough":
      mark.style.textDecorationLine = "line-through";
      mark.style.textDecorationColor = token.decorationColor;
      mark.style.textDecorationThickness = "2px";
      break;
    case "wavy":
      mark.style.textDecorationLine = "underline";
      mark.style.textDecorationStyle = "wavy";
      mark.style.textDecorationColor = token.decorationColor;
      mark.style.textDecorationThickness = "1.75px";
      break;
    case "solid":
    default:
      mark.style.backgroundColor = token.iframeBg;
      break;
  }
}

export function getNoteQuoteStyle(
  color: HighlightColor | string,
  style: HighlightStyle | string = "solid",
): CSSProperties {
  const token = getHighlightToken(color);
  const base: CSSProperties = {
    borderLeft: `4px solid ${token.borderHex}`,
    backgroundColor: token.noteCardBg,
    padding: "8px 10px",
    borderRadius: "6px",
    margin: "6px 0",
  };

  if (style === "strikethrough") {
    base.textDecoration = `line-through 2px ${token.decorationColor}`;
  } else if (style === "underline") {
    base.textDecoration = `underline 2px ${token.decorationColor}`;
  } else if (style === "wavy") {
    base.textDecoration = `underline wavy 1.75px ${token.decorationColor}`;
  }
  return base;
}
