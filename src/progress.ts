// Reading places: what is saved for each book, and the one file that shares them between devices.
// The format is documented in PROGRESS-FORMAT.md.

export const PROGRESS_FORMAT = "read-faster-progress";
export const PROGRESS_VERSION = 1;

export interface ProgressFile {
  format: typeof PROGRESS_FORMAT;
  version: number;
  book: { id: string; title: string; author: string; path: string };
  position: {
    spine: number;        // index of the chapter in the book's reading order (0 = first)
    href: string;         // that chapter's file inside the EPUB (to find the place if the index shifts)
    fraction: number;     // 0..1, how far into the chapter the top of the page is
  };
  percent: number;        // 0..1 over the whole book
  updated: number;        // ms since 1970 (UTC). The newest file wins.
  [extra: string]: unknown; // other fields (for example Read Faster's word and speed) are kept as they are
}

/** Small stable 53-bit hash, as base-36 text. */
export function hashText(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The same book gets the same id on every device: from its identifier and title, not its file name. */
export function bookId(identifier: string, title: string): string {
  return hashText(`${identifier.trim()}\n${title.trim()}`);
}

export function progressFileName(title: string, id: string): string {
  const slug = title.normalize("NFKD").replace(/[^\w]+/g, " ").trim().replace(/\s+/g, "-").toLowerCase().slice(0, 40).replace(/-+$/, "");
  return `${slug || "book"}-${id}.json`;
}

const clamp01 = (n: unknown): number => (typeof n === "number" && isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");

function parseJson(content: string): unknown {
  try { return JSON.parse(content); } catch { return null; }
}

/** Read a progress file's text. Returns null if it is not a valid progress file. */
export function parseProgress(content: string): ProgressFile | null { return checkProgress(parseJson(content)); }

function checkProgress(raw: unknown): ProgressFile | null {
  if (!isRecord(raw) || raw.format !== PROGRESS_FORMAT || typeof raw.version !== "number") return null;
  const { book, position } = raw;
  if (!isRecord(book) || !isRecord(position)) return null;
  const spine = Number(position.spine);
  return {
    ...raw,
    format: PROGRESS_FORMAT,
    version: raw.version,
    book: { id: text(book.id), title: text(book.title), author: text(book.author), path: text(book.path) },
    position: { spine: Number.isInteger(spine) && spine >= 0 ? spine : 0, href: text(position.href), fraction: clamp01(position.fraction) },
    percent: clamp01(raw.percent),
    updated: typeof raw.updated === "number" ? raw.updated : 0,
  };
}

export function serializeProgress(p: ProgressFile): string {
  return JSON.stringify(p, null, 2) + "\n";
}

/** The shared file: one entry per book, under the book's id. A damaged file counts as empty. */
export function parseShared(content: string): Map<string, ProgressFile> {
  const raw = parseJson(content), places = new Map<string, ProgressFile>();
  for (const [id, entry] of Object.entries(isRecord(raw) ? raw : {})) {
    const p = checkProgress(entry);
    if (p) places.set(id, p);
  }
  return places;
}

/** The shared file's new text: `mine` goes in where it is newer, everything else stays. The same text comes back if nothing is. */
export function mergeShared(content: string, mine: Iterable<ProgressFile>): string {
  const raw = parseJson(content), entries: Record<string, unknown> = isRecord(raw) ? { ...raw } : {}, there = parseShared(content);
  let changed = false;
  for (const p of mine) {
    if (p.updated <= (there.get(p.book.id)?.updated ?? -1)) continue;
    entries[p.book.id] = p;
    changed = true;
  }
  return changed ? `{\n${Object.entries(entries).map(([id, p]) => `${JSON.stringify(id)}: ${JSON.stringify(p)}`).join(",\n")}\n}\n` : content;
}

/** Build the file to save. Fields we don't know about (from `previous`) are kept. */
export function makeProgress(
  previous: ProgressFile | null,
  book: ProgressFile["book"],
  position: ProgressFile["position"],
  percent: number,
  now: number,
): ProgressFile {
  return {
    ...(previous ?? {}),
    format: PROGRESS_FORMAT,
    version: PROGRESS_VERSION,
    book,
    position: { spine: position.spine, href: position.href, fraction: clamp01(position.fraction) },
    percent: clamp01(percent),
    updated: now,
  };
}

/**
 * Percent of the whole book (0..1), like a scroll bar for the whole book: the first screen is 0% and the last
 * screen is 100%, however short the chapters are.
 * `top` is how far down the chapter the top of the screen is (0..1) and `view` is how much of the chapter the
 * screen shows (a chapter that fits on one screen has top 0 and view 1). The top of the screen, as a share of
 * the book, is divided by the most it can ever be (the book minus one screen).
 */
export function overallPercent(sizes: number[], index: number, top: number, view: number): number {
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  let before = 0;
  for (let i = 0; i < index && i < sizes.length; i++) before += sizes[i];
  const size = sizes[index] ?? 0;
  const t = clamp01(top), v = clamp01(view);
  const share = (size * v) / total;            // how much of the book one screen is
  if (share >= 1) return 1;                    // the whole book fits on one screen
  return clamp01(((before + size * t) / total) / (1 - share));
}

/** Page mode: the chapter fraction at the top of page `page` (0-based) of `count`, and the share one page shows. */
export function pageView(page: number, count: number): { top: number; view: number } {
  const n = Math.max(1, count);
  return { top: clamp01(page / n), view: 1 / n };
}

/** Scrolling has no pages, so count screenfuls: which one is showing, and how many the chapter has. */
export function screenOf(top: number, view: number): { page: number; count: number } {
  const v = clamp01(view);
  if (v <= 0 || v >= 1) return { page: 1, count: 1 };
  const count = Math.max(1, Math.ceil(1 / v - 0.05));
  if (top + v >= 1 - 1e-6) return { page: count, count };
  return { page: Math.min(count, Math.floor(clamp01(top) / v + 0.05) + 1), count };
}

/** The page whose top is at `top` of the chapter (inverse of the above). */
export function pageForTop(top: number, count: number): number {
  const n = Math.max(1, count);
  return Math.min(n - 1, Math.max(0, Math.floor(clamp01(top) * n + 1e-9)));
}

/** From a percent of the book (as above) to a chapter and the place at the top of the screen. `share` = one screen of the book. */
export function locateScreen(sizes: number[], percent: number, share: number): { index: number; fraction: number; end: boolean } {
  const p = clamp01(percent);
  if (p >= 0.995) return { index: Math.max(0, sizes.length - 1), fraction: 1, end: true };
  return { ...locatePercent(sizes, p * (1 - clamp01(share))), end: false };
}

/** The reverse: which page shows up to `seen` of the chapter at its bottom edge. */
export function pageForSeen(seen: number, count: number): number {
  return Math.min(Math.max(1, count) - 1, Math.max(0, Math.ceil(clamp01(seen) * count - 1e-9) - 1));
}

/** The reverse: which chapter and how far into it a percent of the book falls. */
export function locatePercent(sizes: number[], percent: number): { index: number; fraction: number } {
  const total = sizes.reduce((a, b) => a + b, 0);
  const target = clamp01(percent) * total;
  let acc = 0;
  for (let i = 0; i < sizes.length; i++) {
    if (target <= acc + sizes[i] || i === sizes.length - 1) {
      return { index: i, fraction: sizes[i] > 0 ? clamp01((target - acc) / sizes[i]) : 0 };
    }
    acc += sizes[i];
  }
  return { index: 0, fraction: 0 };
}

/** If the chapter order changed, find the chapter by its file name. */
export function resolveSpineIndex(p: ProgressFile["position"], hrefs: string[]): number {
  if (hrefs[p.spine] === p.href || !p.href) return Math.min(p.spine, Math.max(0, hrefs.length - 1));
  const i = hrefs.indexOf(p.href);
  return i >= 0 ? i : Math.min(p.spine, Math.max(0, hrefs.length - 1));
}
