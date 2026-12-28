// Reading settings (kept per device in the plugin's data.json) and the theme colors.

import type { NightSettings } from "./night.ts";

export type ReadMode = "scroll" | "page";
export type Look = "reading" | "book";
export type ThemeName = "auto" | "light" | "dark" | "sepia" | "black";
export type FontChoice = "serif" | "sans" | "obsidian" | "mono";

export interface ReaderSettings extends NightSettings {
  mode: ReadMode;
  columns: 1 | 2;        // pages shown side by side in page mode (2 only if the window is wide enough)
  look: Look;
  theme: ThemeName;
  fontSize: number;      // percent of normal: 60..300
  fontFamily: FontChoice;
  lineHeight: number;    // 1.0..2.4
  margin: number;        // percent of the width, each side: 0..40
  pageNumber: boolean;   // phones and tablets: show the page while the bars are away
  dashboard: string;      // the note with the book dashboard, for "Add to book dashboard"
  progressFolder: string; // up to 0.5.0 a folder for reading places could be chosen: the places in it still count
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  mode: "scroll",
  columns: 1,
  look: "book",
  theme: "auto",
  fontSize: 100,
  fontFamily: "serif",
  lineHeight: 1.6,
  margin: 5,
  night: "amber",
  nightOn: false,
  nightSet: 0,
  nightAuto: false,
  nightFrom: "21:00",
  nightTo: "07:00",
  pageNumber: false,
  dashboard: "",
  progressFolder: "",
};

// The default folders of earlier versions (0.1.5, then up to 0.1.4). Places saved there are still read.
export const OLD_PROGRESS_FOLDERS = ["EPUB File Reader/progress", "Read Faster/progress"];

export const MAX_MARGIN = 40; // percent of the width on each side

const num = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const pick = <T extends string>(v: unknown, all: readonly T[], d: T): T => (all.includes(v as T) ? (v as T) : d);

const time = (v: unknown, d: string) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
const yes = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

/** Take whatever was saved and make it valid. */
export function cleanSettings(raw: unknown, defaults: ReaderSettings = DEFAULT_SETTINGS): ReaderSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const folder = typeof o.progressFolder === "string" && o.progressFolder.trim() ? o.progressFolder.trim().replace(/^\/+|\/+$/g, "") : defaults.progressFolder;
  return {
    mode: pick(o.mode, ["scroll", "page"] as const, defaults.mode),
    columns: o.columns === 2 || o.columns === "2" ? 2 : 1,
    look: pick(o.look, ["reading", "book"] as const, defaults.look),
    theme: pick(o.theme, ["auto", "light", "dark", "sepia", "black"] as const, defaults.theme),
    fontSize: num(o.fontSize, 60, 300, defaults.fontSize),
    fontFamily: pick(o.fontFamily, ["serif", "sans", "obsidian", "mono"] as const, defaults.fontFamily),
    lineHeight: num(o.lineHeight, 1, 2.4, defaults.lineHeight),
    margin: num(o.margin, 0, MAX_MARGIN, defaults.margin),
    night: pick(o.night, ["warm", "amber", "red"] as const, defaults.night),
    nightOn: yes(o.nightOn, defaults.nightOn),
    nightSet: num(o.nightSet, 0, Number.MAX_SAFE_INTEGER, defaults.nightSet),
    nightAuto: yes(o.nightAuto, defaults.nightAuto),
    nightFrom: time(o.nightFrom, defaults.nightFrom),
    nightTo: time(o.nightTo, defaults.nightTo),
    pageNumber: yes(o.pageNumber, defaults.pageNumber),
    dashboard: typeof o.dashboard === "string" ? o.dashboard : defaults.dashboard,
    progressFolder: folder,
  };
}

/** Settings as read at start-up: whoever still has an old default folder gets the current default. */
export function loadSettings(raw: unknown, defaults: ReaderSettings = DEFAULT_SETTINGS): ReaderSettings {
  const s = cleanSettings(raw, defaults);
  if (OLD_PROGRESS_FOLDERS.includes(s.progressFolder)) s.progressFolder = defaults.progressFolder;
  return s;
}

export interface Colors { bg: string; fg: string; link: string; }

export const THEMES: Record<Exclude<ThemeName, "auto">, Colors> = {
  light: { bg: "#ffffff", fg: "#1b1b1b", link: "#1a5fb4" },
  sepia: { bg: "#f4ecd8", fg: "#4b3b2a", link: "#8a4b08" },
  dark: { bg: "#1e1e1e", fg: "#d6d6d6", link: "#82b4ff" },
  black: { bg: "#000000", fg: "#c4c4c4", link: "#82b4ff" },   // for OLED screens, where black is off
};

export const FONT_STACKS: Record<Exclude<FontChoice, "obsidian">, string> = {
  serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", Cambria, "Times New Roman", serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace',
};
