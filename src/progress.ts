// Reading place, saved as one small JSON file per book inside the vault (not in data.json), so it syncs.
// The format is documented in PROGRESS-FORMAT.md. Read Faster will read and write the same file.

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

/** Read a progress file's text. Returns null if it is not a valid progress file. */
export function parseProgress(content: string): ProgressFile | null {
  let raw: unknown;
  try { raw = JSON.parse(content); } catch { return null; }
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

export function newest(a: ProgressFile | null, b: ProgressFile | null): ProgressFile | null {
  if (!a) return b;
  if (!b) return a;
  return b.updated > a.updated ? b : a;
}

/** Percent of the whole book (0..1) given each chapter's weight and the place in one chapter. */
export function overallPercent(sizes: number[], index: number, fraction: number): number {
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  let before = 0;
  for (let i = 0; i < index && i < sizes.length; i++) before += sizes[i];
  const here = (sizes[index] ?? 0) * clamp01(fraction);
  return clamp01((before + here) / total);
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
