// The book dashboard's rules, without any Obsidian in them: names, options, and which book goes in which group.

import { hashText } from "./progress.ts";

/** A PDF is known by the number inside it and its length, so it keeps its place under any name. */
export const pdfId = (fingerprint: string, pages: number): string => hashText(`pdf\n${fingerprint}\n${pages}`);
export const PDF_TITLE = "PDF";   // part of the place's file name, so it must not depend on the PDF's own name

/** What the saved place of a note is filed under. */
export const fileId = (path: string): string => hashText(`file\n${path}`);

export interface ShelfBook {
  path: string;
  title: string;
  author: string;
  kind: "epub" | "pdf" | "file";
  mark: Mark | null;        // what the reader said about it; wins over the guess from `percent`
  percent: number | null;   // 0..1, or null if the book was never opened
  updated: number;          // when it was last read (ms)
}

export type Mark = "reading" | "paused" | "finished";

export const isMark = (v: unknown): v is Mark => v === "reading" || v === "paused" || v === "finished";

/** `paths`: the folders and files listed in the block. */
export interface ShelfOptions { paths: string[]; now: number; }

export interface ShelfGroup { name: string; books: ShelfBook[]; }

/** "Reilly, Tanya;" is "Tanya Reilly". Names that are not clearly one "Last, First" stay as they are. */
export function tidyAuthor(name: string): string {
  const clean = name.replace(/[;,\s]+$/, "").trim();
  const parts = clean.split(",").map((p) => p.trim());
  return parts.length === 2 && parts[0] && parts[1] && !/\s(and|&|y)\s|&|;/.test(clean) ? `${parts[1]} ${parts[0]}` : clean;
}

/** The title without its subtitle: there is little room under a cover. */
export function shortTitle(title: string): string {
  const cut = title.split(/:\s| \(|_ | \/ /)[0].trim();
  return cut.length >= 3 ? cut : title.trim();
}

/** From a file name such as "The Prince - Niccolò Machiavelli". */
export function fromFileName(name: string): { title: string; author: string } {
  const i = name.lastIndexOf(" - ");
  return i > 0 ? { title: name.slice(0, i).trim(), author: name.slice(i + 3).trim() } : { title: name, author: "" };
}

const tidyPath = (line: string): string => line.trim().replace(/^[-*]\s+/, "").replace(/^\[\[(.*?)(\|.*)?\]\]$/, "$1").replace(/^folder\s*:\s*/i, "").replace(/^\/+|\/+$/g, "");

const NOW = /^\s*now\s*:\s*(\d+)\s*$/i;

/** The lines inside the code block: a folder or a file on each, and "now: 6". An empty block means the note's own folder. */
export function shelfOptions(source: string, noteFolder: string): ShelfOptions {
  const paths: string[] = [];
  let now = 6;
  for (const line of source.split("\n")) {
    const m = NOW.exec(line);
    if (m) { now = Math.min(50, Math.max(1, Number(m[1]))); continue; }
    if (!line.trim()) continue;
    const path = tidyPath(line);
    if (!paths.includes(path)) paths.push(path);
  }
  return { paths: paths.length ? paths : [noteFolder], now };
}

export const inFolder = (path: string, folder: string): boolean => !folder || path.startsWith(`${folder}/`);

/** Is this file on the list? A folder brings its books and PDFs; any other file has to be listed itself. */
export function isListed(path: string, paths: string[]): boolean {
  return paths.some((p) => p === path || (/\.(epub|pdf)$/i.test(path) && inFolder(path, p)));
}

/** Run `change` on the lines of every epub-library block of a note. */
function editBlocks(note: string, change: (lines: string[]) => string[]): string {
  return note.replace(/^([ \t]*)(`{3,}|~{3,})epub-library[ \t]*\r?\n([\s\S]*?)^[ \t]*\2/gm, (all: string, _pad: string, _fence: string, body: string) => {
    const lines = body.split(/\r?\n/).slice(0, -1), next = change(lines);
    if (next === lines) return all;
    const at = all.indexOf("\n") + 1;
    return all.slice(0, at) + next.map((l) => `${l}\n`).join("") + all.slice(at + body.length);
  });
}

/** Everything the note's blocks list. */
export function listedIn(note: string, noteFolder: string): string[] {
  const out: string[] = [];
  editBlocks(note, (lines) => { out.push(...shelfOptions(lines.join("\n"), noteFolder).paths); return lines; });
  return out;
}

/** Add a path to the note's first block. An empty block stood for the note's folder, so that is written down first. */
export function addToBlock(note: string, path: string, noteFolder: string): string {
  let first = true;
  return editBlocks(note, (lines) => {
    if (!first) return lines;
    first = false;
    const named = lines.some((l) => l.trim() && !NOW.test(l));
    if (isListed(path, shelfOptions(lines.join("\n"), noteFolder).paths)) return lines;
    return [...lines, ...(named ? [] : [noteFolder || "/"]), path];
  });
}

/** Follow a file or folder that was renamed or moved. */
export function renameInBlocks(note: string, from: string, to: string): string {
  return editBlocks(note, (lines) => {
    let changed = false;
    const next = lines.map((l) => {
      const p = tidyPath(l);
      if (NOW.test(l) || !p || (p !== from && !p.startsWith(`${from}/`))) return l;
      changed = true;
      return to + p.slice(from.length);
    });
    return changed ? next : lines;
  });
}

const DONE = 0.98;

/** The books in groups. What the reader marked comes first; the rest is guessed from the percent. */
export function groupBooks(books: ShelfBook[], now: number): ShelfGroup[] {
  const byTitle = (a: ShelfBook, b: ShelfBook) => a.title.localeCompare(b.title);
  const recent = (a: ShelfBook, b: ShelfBook) => b.updated - a.updated || byTitle(a, b);
  const is = (m: Mark) => books.filter((b) => b.mark === m);
  const free = books.filter((b) => !b.mark);
  const started = free.filter((b) => b.percent && b.percent < DONE).sort(recent);
  const marked = is("reading"), room = Math.max(0, now - marked.length);
  return [
    { name: "Reading now", books: [...marked, ...started.slice(0, room)].sort(recent) },
    { name: "Also started", books: started.slice(room) },
    { name: "Paused", books: is("paused").sort(recent) },
    { name: "Not started", books: free.filter((b) => !b.percent).sort(byTitle) },
    { name: "Finished", books: [...is("finished"), ...free.filter((b) => (b.percent ?? 0) >= DONE)].sort(recent) },
  ].filter((g) => g.books.length > 0);
}
